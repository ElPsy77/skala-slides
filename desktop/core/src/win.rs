//! Тонкие обёртки над Windows: группа процессов, событие, единственный запуск, сообщение человеку.

use std::{
    ffi::OsStr,
    io,
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    process::Child,
    ptr::null,
    time::Duration,
};

use windows_sys::Win32::{
    Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, SYSTEMTIME, WAIT_OBJECT_0},
    Storage::FileSystem::GetDiskFreeSpaceExW,
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject,
        },
        Registry::{HKEY_CURRENT_USER, KEY_SET_VALUE, REG_SZ, RegCloseKey, RegOpenKeyExW, RegSetValueExW},
        SystemInformation::GetLocalTime,
        Threading::{
            CreateEventW, CreateMutexW, EVENT_MODIFY_STATE, OpenEventW, OpenProcess,
            PROCESS_SYNCHRONIZE, SetEvent, WaitForMultipleObjects, WaitForSingleObject,
        },
    },
    UI::WindowsAndMessaging::{
        IDYES, MB_ICONERROR, MB_ICONQUESTION, MB_OK, MB_SETFOREGROUND, MB_YESNO, MessageBoxW,
    },
};

fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}

fn own(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: Windows только что отдала этот описатель нам, больше им никто не владеет.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

fn millis(time: Duration) -> u32 {
    u32::try_from(time.as_millis()).unwrap_or(u32::MAX - 1)
}

/// Группа процессов: всё, что запустила программа, останавливается вместе.
pub struct Job(OwnedHandle);

impl Job {
    /// `with_us`: группа закрывается вместе с нами, даже если нас сняли в диспетчере задач.
    pub fn new(with_us: bool) -> io::Result<Job> {
        // SAFETY: безымянная группа с обычными правами.
        let job = own(unsafe { CreateJobObjectW(null(), null()) })?;
        if with_us {
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: размер и вид структуры соответствуют друг другу.
            let done = unsafe {
                SetInformationJobObject(
                    job.as_raw_handle(),
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of_val(&limits) as u32,
                )
            };
            if done == 0 {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(Job(job))
    }

    pub fn add(&self, child: &Child) -> io::Result<()> {
        // SAFETY: оба описателя живы, пока живы их владельцы.
        match unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), child.as_raw_handle()) } {
            0 => Err(io::Error::last_os_error()),
            _ => Ok(()),
        }
    }

    pub fn stop(&self) {
        // SAFETY: описатель жив. Группа уже пуста: останавливать нечего, и это не ошибка.
        unsafe { TerminateJobObject(self.0.as_raw_handle(), 1) };
    }
}

/// Именованный сигнал между двумя нашими программами.
pub struct Signal(OwnedHandle);

impl Signal {
    pub fn create(name: &str) -> io::Result<Signal> {
        // SAFETY: имя заканчивается нулём и живёт до конца вызова.
        own(unsafe { CreateEventW(null(), 1, 0, wide(name).as_ptr()) }).map(Signal)
    }

    /// Подать сигнал, если его кто-то ждёт.
    pub fn send(name: &str) -> bool {
        // SAFETY: имя заканчивается нулём и живёт до конца вызова.
        let found = own(unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, wide(name).as_ptr()) });
        // SAFETY: описатель только что получен и жив.
        found.is_ok_and(|s| unsafe { SetEvent(s.as_raw_handle()) } != 0)
    }
}

#[derive(Debug, PartialEq)]
pub enum Waited {
    Signal,
    Exit,
    Timeout,
}

/// Что случится раньше: сигнал, конец процесса или конец терпения.
pub fn wait(signal: &Signal, child: &Child, time: Duration) -> Waited {
    let both = [signal.0.as_raw_handle(), child.as_raw_handle()];
    // SAFETY: два живых описателя.
    match unsafe { WaitForMultipleObjects(2, both.as_ptr(), 0, millis(time)) } {
        x if x == WAIT_OBJECT_0 => Waited::Signal,
        x if x == WAIT_OBJECT_0 + 1 => Waited::Exit,
        _ => Waited::Timeout,
    }
}

/// Ждёт конца чужого процесса. Процесса уже нет: ждать нечего.
pub fn wait_for_exit(pid: u32, time: Duration) -> bool {
    // SAFETY: просим только право ждать.
    let Ok(process) = own(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) }) else {
        return true;
    };
    // SAFETY: описатель жив.
    unsafe { WaitForSingleObject(process.as_raw_handle(), millis(time)) == WAIT_OBJECT_0 }
}

/// Пока это значение живо, второй такой же запуск знает, что он лишний.
pub struct Only(#[allow(dead_code)] OwnedHandle);

impl Only {
    pub fn claim(name: &str) -> Option<Only> {
        // SAFETY: имя заканчивается нулём и живёт до конца вызова.
        let handle = unsafe { CreateMutexW(null(), 1, wide(name).as_ptr()) };
        // SAFETY: код ошибки читаем сразу после вызова.
        let taken = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        let only = own(handle).ok().map(Only);
        if taken { None } else { only }
    }
}

/// Короткое имя папки для замков и сигналов: у каждой установки и каждой папки данных они свои.
pub fn short_name(folder: &std::path::Path) -> String {
    let path = folder.to_string_lossy().to_lowercase().replace('/', "\\");
    let sum = path.trim_end_matches('\\').bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{sum:016x}")
}

/// Дата и время по часам человека: 2026-12-27 14-05-09. Годится для имени папки.
pub fn stamp() -> String {
    let mut t = SYSTEMTIME::default();
    // SAFETY: Windows заполняет нашу структуру.
    unsafe { GetLocalTime(&raw mut t) };
    format!("{:04}-{:02}-{:02} {:02}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

/// Окно Windows с одной кнопкой: для случаев, когда своё окно открыть не удалось.
pub fn tell(text: &str) {
    // SAFETY: строки заканчиваются нулём и живут до конца вызова.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(text).as_ptr(),
            wide("Скала").as_ptr(),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
        );
    }
}

pub fn ask(text: &str) -> bool {
    // SAFETY: строки заканчиваются нулём и живут до конца вызова.
    let answer = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(text).as_ptr(),
            wide("Скала").as_ptr(),
            MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND,
        )
    };
    answer == IDYES
}

/// Версия в «Установленных приложениях» Windows. Раздел создал установщик; нет его, значит, программу не устанавливали.
pub fn show_version(version: &str) {
    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\SkalaSlides";
    let (key, value) = (wide(KEY), wide(version));
    let mut handle = std::ptr::null_mut();
    // SAFETY: строки заканчиваются нулём, размер данных указан в байтах, раздел закрываем сами.
    unsafe {
        if RegOpenKeyExW(HKEY_CURRENT_USER, key.as_ptr(), 0, KEY_SET_VALUE, &raw mut handle) == 0 {
            RegSetValueExW(handle, wide("DisplayVersion").as_ptr(), 0, REG_SZ, value.as_ptr().cast(), (value.len() * 2) as u32);
            RegCloseKey(handle);
        }
    }
}

/// Сколько места осталось на диске, где лежит папка. None: Windows не ответила.
pub fn free_space(folder: &std::path::Path) -> Option<u64> {
    let mut free = 0u64;
    // SAFETY: путь заканчивается нулём, лишние ответы не просим.
    let done = unsafe {
        GetDiskFreeSpaceExW(
            wide(folder).as_ptr(),
            &raw mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (done != 0).then_some(free)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };

    /// Долгая и тихая программа, которая есть в любой Windows.
    fn sleeper() -> Child {
        Command::new(r"C:\Windows\System32\ping.exe")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(Stdio::null())
            .creation_flags(0x0800_0000)
            .spawn()
            .unwrap()
    }

    #[test]
    fn group_that_dies_with_us_takes_its_programs_along() {
        let mut child = sleeper();
        let job = Job::new(true).unwrap();
        job.add(&child).unwrap();
        drop(job);
        assert!(wait_for_exit(child.id(), Duration::from_secs(5)));
        child.wait().unwrap();
    }

    #[test]
    fn group_without_that_wish_leaves_its_programs_running() {
        let mut child = sleeper();
        let job = Job::new(false).unwrap();
        job.add(&child).unwrap();
        drop(job);
        assert!(child.try_wait().unwrap().is_none());
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn signal_is_heard_and_silence_ends() {
        let mut child = sleeper();
        let name = format!("skala-test-{}", std::process::id());
        let signal = Signal::create(&name).unwrap();
        assert_eq!(wait(&signal, &child, Duration::from_millis(50)), Waited::Timeout);
        assert!(Signal::send(&name));
        assert_eq!(wait(&signal, &child, Duration::from_millis(50)), Waited::Signal);
        assert!(!Signal::send("skala-test-никто-не-ждёт"));
        child.kill().unwrap();
        child.wait().unwrap();
        let quiet = Signal::create(&format!("{name}-2")).unwrap();
        assert_eq!(wait(&quiet, &child, Duration::from_secs(5)), Waited::Exit);
    }

    #[test]
    fn second_claim_is_refused_until_the_first_is_gone() {
        let name = format!("skala-test-only-{}", std::process::id());
        let first = Only::claim(&name);
        assert!(first.is_some());
        assert!(Only::claim(&name).is_none());
        drop(first);
        assert!(Only::claim(&name).is_some());
    }

    #[test]
    fn one_folder_has_one_name_however_it_is_written() {
        let name = |p: &str| short_name(std::path::Path::new(p));
        assert_eq!(name(r"C:\Программы\Скала"), name("c:/программы/скала/"));
        assert_ne!(name(r"C:\Скала"), name(r"C:\Скала 2"));
    }

    #[test]
    fn free_space_is_known() {
        assert!(free_space(&std::env::temp_dir()).unwrap() > 0);
    }
}
