//! Загрузка: только по HTTPS, только с GitHub, с докачкой после обрыва и остановкой.

use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
    thread,
    time::Duration,
};

use semver::Version;
use ureq::{
    Agent, Body,
    http::{Response, Uri, header},
    tls::{RootCerts, TlsConfig, TlsProvider},
};

use crate::{Result, Trouble, package, package::Step};

const GITHUB: &str = "https://github.com/ElPsy77/skala-slides/releases/download";
const TRIES: u32 = 6;

/// Откуда программа берёт обновления. Адреса файлов она составляет сама, в список версий они не входят.
pub struct Source {
    base: String,
    agent: Agent,
    pause: Duration,
}

fn internet(e: impl std::fmt::Display) -> Trouble {
    Trouble::Internet(e.to_string())
}

impl Source {
    /// Пробная сборка может брать обновления с этого же компьютера: SKALA_UPDATE_SOURCE при сборке.
    pub fn built_in() -> Source {
        Source::new(option_env!("SKALA_UPDATE_SOURCE").unwrap_or(GITHUB), Duration::from_secs(2))
    }

    pub fn new(base: &str, pause: Duration) -> Source {
        // Сертификаты проверяет Windows: антивирусы часто смотрят защищённые соединения через свой сертификат.
        let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build();
        let agent = Agent::config_builder()
            .tls_config(tls)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_per_read(Some(Duration::from_secs(45)))
            .user_agent("skala-slides")
            .build()
            .into();
        Source { base: base.trim_end_matches('/').into(), agent, pause }
    }

    pub fn list(&self) -> String {
        format!("{}/updates/versions.json", self.base)
    }

    pub fn archive(&self, v: &Version) -> String {
        format!("{}/v{v}/Skala-{v}-x64.zip", self.base)
    }

    /// GitHub отдаёт файлы с соседних адресов. Дальше них перенаправление не пойдёт.
    fn allowed(&self, url: &Uri) -> bool {
        let base: Uri = self.base.parse().expect("адрес обновлений");
        let host = url.host().unwrap_or_default();
        if base.host() == Some("github.com") {
            return url.scheme_str() == Some("https") && (host == "github.com" || host.ends_with(".githubusercontent.com"));
        }
        url.scheme() == base.scheme() && url.authority() == base.authority()
    }

    fn get(&self, url: &str, from: u64) -> Result<Response<Body>> {
        let mut url: Uri = url.parse().map_err(internet)?;
        for _ in 0..6 {
            if !self.allowed(&url) {
                return Err(internet(format!("чужой адрес {}", url.host().unwrap_or_default())));
            }
            let mut request = self.agent.get(url.clone());
            if from > 0 {
                request = request.header(header::RANGE, format!("bytes={from}-"));
            }
            let answer = request.call().map_err(internet)?;
            if !answer.status().is_redirection() {
                return Ok(answer);
            }
            let next = answer.headers().get(header::LOCATION).and_then(|l| l.to_str().ok()).unwrap_or_default();
            url = next.parse().map_err(internet)?;
        }
        Err(internet("слишком много перенаправлений"))
    }

    pub fn text(&self, url: &str) -> Result<String> {
        let mut answer = self.get(url, 0)?;
        match answer.status().as_u16() {
            200 => answer.body_mut().with_config().limit(20 << 20).read_to_string().map_err(internet),
            code => Err(internet(format!("ответ {code}"))),
        }
    }

    /// Скачивает файл точного размера и с точной суммой. Недокачанное остаётся рядом и продолжится в следующий раз.
    pub fn file(&self, url: &str, dest: &Path, size: u64, sum: &str, step: Step) -> Result<()> {
        let part = dest.with_extension("part");
        fs::create_dir_all(dest.parent().unwrap_or(Path::new(".")))?;
        let mut tries = 0;
        loop {
            let got = fs::metadata(&part).map_or(0, |m| m.len());
            if got == size {
                break;
            }
            if got > size {
                fs::remove_file(&part)?;
                continue;
            }
            match self.pour(url, &part, got, size, step) {
                Err(Trouble::Internet(_)) if tries < TRIES => {
                    tries += 1;
                    if !step(fs::metadata(&part).map_or(0, |m| m.len()), size) {
                        return Err(Trouble::Stopped);
                    }
                    thread::sleep(self.pause);
                }
                other => other?,
            }
        }
        if package::digest(&part)? != (size, sum.to_owned()) {
            fs::remove_file(&part)?;
            return Err(Trouble::Damaged("архив".into()));
        }
        fs::rename(part, dest)?;
        Ok(())
    }

    fn pour(&self, url: &str, part: &Path, got: u64, size: u64, step: Step) -> Result<()> {
        let mut answer = self.get(url, got)?;
        let mut done = match answer.status().as_u16() {
            206 => got,
            200 => 0, // продолжать не умеет: начинаем сначала
            code => return Err(internet(format!("ответ {code}"))),
        };
        let mut file: File = if done > 0 { OpenOptions::new().append(true).open(part)? } else { File::create(part)? };
        let mut body = answer.body_mut().as_reader();
        let mut buffer = vec![0u8; 1 << 16];
        while done < size {
            let n = body.read(&mut buffer).map_err(internet)?;
            if n == 0 {
                return Err(internet("связь оборвалась"));
            }
            file.write_all(&buffer[..n])?;
            done += n as u64;
            if !step(done, size) {
                return Err(Trouble::Stopped);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Temp;
    use sha2::{Digest, Sha256};
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        sync::{Arc, Mutex},
    };

    /// Маленький сайт: отдаёт один файл, умеет продолжать с места, обрывать связь и перенаправлять.
    struct Site {
        base: String,
        asked: Arc<Mutex<Vec<String>>>,
    }

    fn site(data: Vec<u8>, mut breaks: u32, redirect: Option<String>) -> Site {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let (mut from, mut path) = (0usize, String::new());
                for line in BufReader::new(stream.try_clone().unwrap()).lines().map_while(std::result::Result::ok) {
                    if line.is_empty() {
                        break;
                    }
                    if let Some(p) = line.strip_prefix("GET ") {
                        path = p.split(' ').next().unwrap().into();
                    }
                    if let Some(r) = line.to_lowercase().strip_prefix("range: bytes=") {
                        from = r.trim_end_matches('-').parse().unwrap();
                    }
                }
                log.lock().unwrap().push(format!("{path} {from}"));
                if let Some(to) = redirect.as_ref().filter(|_| !path.starts_with("/real")) {
                    let _ = write!(stream, "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let rest = &data[from..];
                let status = if from > 0 { "206 Partial Content" } else { "200 OK" };
                let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", rest.len());
                let cut = if breaks > 0 { rest.len() / 2 } else { rest.len() };
                breaks = breaks.saturating_sub(1);
                let _ = stream.write_all(&rest[..cut]);
            }
        });
        Site { base, asked }
    }

    fn data() -> (Vec<u8>, String) {
        let d: Vec<u8> = (0..400_000u32).map(|i| (i % 251) as u8).collect();
        let sum = package::hex(Sha256::digest(&d));
        (d, sum)
    }

    fn source(base: &str) -> Source {
        Source::new(base, Duration::from_millis(1))
    }

    #[test]
    fn broken_connection_continues_from_the_same_place() {
        let (d, sum) = data();
        let (t, s) = (Temp::new(), site(d.clone(), 2, None));
        source(&s.base).file(&format!("{}/a", s.base), &t.join("a.zip"), d.len() as u64, &sum, &mut |_, _| true).unwrap();
        assert_eq!(fs::read(t.join("a.zip")).unwrap(), d);
        assert_eq!(*s.asked.lock().unwrap(), ["/a 0", "/a 200000", "/a 300000"]);
        assert_eq!(fs::read_dir(&*t).unwrap().count(), 1);
    }

    #[test]
    fn stopped_download_is_continued_next_time() {
        let (d, sum) = data();
        let (t, s) = (Temp::new(), site(d.clone(), 0, None));
        let (from, url) = (source(&s.base), format!("{}/a", s.base));
        assert!(matches!(from.file(&url, &t.join("a.zip"), d.len() as u64, &sum, &mut |done, _| done < 100_000), Err(Trouble::Stopped)));
        assert!(!t.join("a.zip").exists());
        from.file(&url, &t.join("a.zip"), d.len() as u64, &sum, &mut |_, _| true).unwrap();
        assert!(!s.asked.lock().unwrap()[1].ends_with(" 0"));
    }

    #[test]
    fn file_with_a_wrong_sum_is_thrown_away() {
        let (d, _) = data();
        let (t, s) = (Temp::new(), site(d.clone(), 0, None));
        let r = source(&s.base).file(&format!("{}/a", s.base), &t.join("a.zip"), d.len() as u64, &"0".repeat(64), &mut |_, _| true);
        assert!(matches!(r, Err(Trouble::Damaged(_))));
        assert_eq!(fs::read_dir(&*t).unwrap().count(), 0);
    }

    #[test]
    fn redirect_to_a_foreign_site_is_refused() {
        let (d, _) = data();
        let foreign = site(d.clone(), 0, None);
        let s = site(d, 0, Some(format!("{}/real", foreign.base)));
        assert!(matches!(source(&s.base).text(&format!("{}/a", s.base)), Err(Trouble::Internet(_))));
        assert!(foreign.asked.lock().unwrap().is_empty());
    }

    #[test]
    fn only_github_over_https_is_allowed() {
        let s = source(GITHUB);
        let ok = |u: &str| s.allowed(&u.parse().unwrap());
        assert!(ok(&s.list()) && ok("https://release-assets.githubusercontent.com/x") && ok("https://objects.githubusercontent.com/x"));
        for bad in ["http://github.com/x", "https://github.com.evil.org/x", "https://evilgithubusercontent.com/x", "https://example.org/x"] {
            assert!(!ok(bad), "{bad}");
        }
        let v = "1.3.0-beta.4".parse().unwrap();
        assert_eq!(s.archive(&v), "https://github.com/ElPsy77/skala-slides/releases/download/v1.3.0-beta.4/Skala-1.3.0-beta.4-x64.zip");
    }

    #[test]
    fn no_connection_is_reported() {
        let r = source("http://127.0.0.1:9").text("http://127.0.0.1:9/x");
        assert!(matches!(r, Err(Trouble::Internet(_))));
    }
}
