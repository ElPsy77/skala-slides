//! Папка версии: список файлов с суммами, его подпись, распаковка архива, проверка того, что лежит на диске.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::{Component, Path, PathBuf},
};

use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use zip::ZipArchive;

use crate::{Result, Trouble, feed::Channel, seal::Keys};

const LIST: &str = "files.json";
const SEAL: &str = "files.json.sig";
/// Окно программы внутри папки версии.
pub const WINDOW: &str = "Skala.exe";

/// Получает, сколько байт сделано и сколько всего. Ответ `false` останавливает работу.
pub type Step<'a> = &'a mut dyn FnMut(u64, u64) -> bool;

#[derive(Debug, Clone, Deserialize)]
pub struct Package {
    pub version: Version,
    pub channel: Channel,
    pub date: String,
    pub data: u32,
    files: BTreeMap<String, (u64, String)>,
}

fn damaged(what: impl Into<String>) -> Trouble {
    Trouble::Damaged(what.into())
}

pub(crate) fn hex(sum: impl AsRef<[u8]>) -> String {
    sum.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// Переписывает файл и считает его сумму.
fn pour(from: &mut impl Read, to: &mut impl Write, mut each: impl FnMut(u64) -> bool) -> Result<(u64, String)> {
    let (mut hash, mut size, mut buffer) = (Sha256::new(), 0u64, vec![0u8; 1 << 17]);
    loop {
        let n = from.read(&mut buffer)?;
        if n == 0 {
            return Ok((size, hex(hash.finalize())));
        }
        hash.update(&buffer[..n]);
        to.write_all(&buffer[..n])?;
        size += n as u64;
        if !each(n as u64) {
            return Err(Trouble::Stopped);
        }
    }
}

pub fn digest(file: &Path) -> Result<(u64, String)> {
    pour(&mut BufReader::new(File::open(file)?), &mut io::sink(), |_| true)
}

impl Package {
    fn parse(list: &[u8], seal: &str, keys: &Keys) -> Result<Package> {
        keys.check(list, seal)?;
        let package: Package = serde_json::from_slice(list).map_err(|_| damaged(LIST))?;
        // Список подписан, но путь наружу не нужен ни одному файлу.
        let inside = |name: &String| !name.contains([':', '\\']) && Path::new(name).components().all(|c| matches!(c, Component::Normal(_)));
        match package.files.contains_key(WINDOW) && package.files.keys().all(inside) {
            true => Ok(package),
            false => Err(damaged(LIST)),
        }
    }

    fn total(&self) -> u64 {
        self.files.values().map(|(size, _)| size).sum()
    }
}

/// Все версии, которые лежат на диске: папка `versions`.
pub struct Shelf(PathBuf);

impl Shelf {
    pub fn new(root: &Path) -> Shelf {
        Shelf(root.join("versions"))
    }

    pub fn folder(&self, version: &Version) -> PathBuf {
        self.0.join(version.to_string())
    }

    /// Версии, которые можно запустить.
    pub fn here(&self) -> Vec<Version> {
        let Ok(list) = fs::read_dir(&self.0) else { return Vec::new() };
        list.flatten()
            .filter(|d| d.path().join(WINDOW).is_file() && d.path().join(LIST).is_file())
            .filter_map(|d| d.file_name().to_str()?.parse().ok())
            .collect()
    }

    /// Подпись и каждый файл версии, которая уже на диске.
    pub fn check(&self, version: &Version, keys: &Keys, step: Step) -> Result<Package> {
        let folder = self.folder(version);
        let list = fs::read(folder.join(LIST))?;
        let package = Package::parse(&list, &fs::read_to_string(folder.join(SEAL)).unwrap_or_default(), keys)?;
        if package.version != *version {
            return Err(damaged("не та версия"));
        }
        let (total, mut done) = (package.total(), 0);
        for (name, (size, sum)) in &package.files {
            let found = digest(&folder.join(name)).map_err(|_| damaged(name.clone()))?;
            if found != (*size, sum.clone()) {
                return Err(damaged(name.clone()));
            }
            done += size;
            if !step(done, total) {
                return Err(Trouble::Stopped);
            }
        }
        Ok(package)
    }

    /// Такой же файл из другой версии: одинаковое не занимает место дважды.
    fn twin(&self, name: &str, size: u64, sum: &str, others: &[Version]) -> Option<PathBuf> {
        let mut files = others.iter().map(|v| self.folder(v).join(name));
        files.find(|f| fs::metadata(f).is_ok_and(|m| m.len() == size) && digest(f).is_ok_and(|(_, s)| s == sum))
    }

    /// Распаковывает архив. Папка версии появляется сразу целой: до переименования её никто не видит.
    pub fn unpack(&self, archive: &Path, version: &Version, keys: &Keys, step: Step) -> Result<Package> {
        let mut zip = ZipArchive::new(BufReader::new(File::open(archive)?)).map_err(|_| damaged("архив"))?;
        let mut small = |name: &str| -> Result<Vec<u8>> {
            let mut data = Vec::new();
            zip.by_name(name).map_err(|_| damaged(name))?.take(8 << 20).read_to_end(&mut data)?;
            Ok(data)
        };
        let (list, seal) = (small(LIST)?, small(SEAL)?);
        let package = Package::parse(&list, &String::from_utf8_lossy(&seal), keys)?;
        if package.version != *version {
            return Err(damaged("не та версия"));
        }
        let temp = self.0.join(format!(".{version}.part"));
        clear(&temp)?;
        let others = self.here();
        let (total, mut done) = (package.total(), 0);
        for (name, (size, sum)) in &package.files {
            let dest = temp.join(name);
            fs::create_dir_all(dest.parent().unwrap_or(&temp))?;
            if self.twin(name, *size, sum, &others).is_some_and(|f| fs::hard_link(f, &dest).is_ok()) {
                done += size;
                if !step(done, total) {
                    return Err(Trouble::Stopped);
                }
                continue;
            }
            let mut packed = zip.by_name(name).map_err(|_| damaged(name.clone()))?.take(size + 1);
            let written = pour(&mut packed, &mut File::create(&dest)?, |n| {
                done += n;
                step(done, total)
            })?;
            if written != (*size, sum.clone()) {
                return Err(damaged(name.clone()));
            }
        }
        fs::write(temp.join(LIST), list)?;
        fs::write(temp.join(SEAL), seal)?;
        let folder = self.folder(version);
        clear(&folder)?;
        fs::rename(temp, folder)?;
        Ok(package)
    }

    /// Что версия говорит о себе. Подпись здесь не проверяется: это только для показа в списке.
    pub fn about(&self, version: &Version) -> Option<Package> {
        serde_json::from_slice(&fs::read(self.folder(version).join(LIST)).ok()?).ok()
    }

    /// Убирает версию с диска по просьбе человека.
    pub fn remove(&self, version: &Version) -> io::Result<()> {
        clear(&self.folder(version))
    }

}

fn clear(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
pub(crate) mod testing {
    use super::*;
    use crate::seal::testing::Owner;
    use zip::{ZipWriter, write::SimpleFileOptions};

    pub struct Archive {
        pub files: Vec<(String, Vec<u8>)>,
    }

    impl Archive {
        /// Архив версии так, как его делает desktop/build.py.
        pub fn new(version: &str, owner: &Owner, files: &[(&str, &[u8])]) -> Archive {
            let sums: serde_json::Map<_, _> = files
                .iter()
                .map(|(name, data)| (name.to_string(), serde_json::json!([data.len(), hex(Sha256::digest(data))])))
                .collect();
            let list = serde_json::json!({ "version": version, "channel": "stable", "date": "2026-12-27", "data": 1, "files": sums }).to_string();
            let seal = owner.sign(list.as_bytes());
            let mut all: Vec<(String, Vec<u8>)> = files.iter().map(|(n, d)| (n.to_string(), d.to_vec())).collect();
            all.push((LIST.into(), list.into_bytes()));
            all.push((SEAL.into(), seal.into_bytes()));
            Archive { files: all }
        }

        /// Подменяет содержимое одного файла, не трогая список и подпись.
        pub fn forge(mut self, name: &str, data: &[u8]) -> Archive {
            self.files.iter_mut().find(|(n, _)| n == name).unwrap().1 = data.to_vec();
            self
        }

        pub fn save(&self, to: &Path) -> PathBuf {
            let mut z = ZipWriter::new(File::create(to).unwrap());
            for (name, data) in &self.files {
                z.start_file(name, SimpleFileOptions::default()).unwrap();
                z.write_all(data).unwrap();
            }
            z.finish().unwrap();
            to.to_path_buf()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{testing::Archive, *};
    use crate::{seal::testing::Owner, testing::Temp};
    use std::os::windows::fs::MetadataExt;

    const FILES: &[(&str, &[u8])] = &[(WINDOW, b"window"), ("server/_internal/python.dll", b"python")];

    fn v(s: &str) -> Version {
        s.parse().unwrap()
    }

    fn quiet() -> impl FnMut(u64, u64) -> bool {
        |_, _| true
    }

    #[test]
    fn signed_archive_becomes_a_version_that_passes_the_check() {
        let (t, owner) = (Temp::new(), Owner::new());
        let (shelf, keys) = (Shelf::new(&t), owner.keys());
        let archive = Archive::new("1.3.0", &owner, FILES).save(&t.join("a.zip"));
        let mut seen = Vec::new();
        let p = shelf.unpack(&archive, &v("1.3.0"), &keys, &mut |a, b| { seen.push((a, b)); true }).unwrap();
        assert_eq!((p.data, p.date.as_str(), seen.last()), (1, "2026-12-27", Some(&(12, 12))));
        assert_eq!(shelf.here(), [v("1.3.0")]);
        assert_eq!(fs::read(shelf.folder(&v("1.3.0")).join("server/_internal/python.dll")).unwrap(), b"python");
        assert!(shelf.check(&v("1.3.0"), &keys, &mut quiet()).is_ok());
        assert_eq!(shelf.about(&v("1.3.0")).unwrap().version, v("1.3.0"));
    }

    #[test]
    fn one_changed_byte_is_enough_to_refuse() {
        let (t, owner) = (Temp::new(), Owner::new());
        let shelf = Shelf::new(&t);
        for (what, archive) in [
            ("файл", Archive::new("1.3.0", &owner, FILES).forge(WINDOW, b"virus!")),
            ("файл длиннее", Archive::new("1.3.0", &owner, FILES).forge(WINDOW, b"window and something else")),
            ("чужая подпись", Archive::new("1.3.0", &Owner::new(), FILES)),
            ("другая версия под этим номером", Archive::new("1.2.0", &owner, FILES)),
            ("путь наружу", Archive::new("1.3.0", &owner, &[(WINDOW, b"window"), ("../../evil.exe", b"evil")])),
            ("нет самой программы", Archive::new("1.3.0", &owner, &[("server/a.dll", b"a")])),
        ] {
            let file = archive.save(&t.join("a.zip"));
            assert!(shelf.unpack(&file, &v("1.3.0"), &owner.keys(), &mut quiet()).is_err(), "{what}");
            assert!(shelf.here().is_empty(), "{what}");
        }
        fs::write(t.join("a.zip"), b"PK-oborvano").unwrap();
        assert!(matches!(shelf.unpack(&t.join("a.zip"), &v("1.3.0"), &owner.keys(), &mut quiet()), Err(Trouble::Damaged(_))));
        assert!(!t.join("evil.exe").exists());
    }

    #[test]
    fn stopped_halfway_leaves_no_version_behind() {
        let (t, owner) = (Temp::new(), Owner::new());
        let shelf = Shelf::new(&t);
        let archive = Archive::new("1.3.0", &owner, FILES).save(&t.join("a.zip"));
        assert!(matches!(shelf.unpack(&archive, &v("1.3.0"), &owner.keys(), &mut |done, _| done < 10), Err(Trouble::Stopped)));
        assert!(shelf.here().is_empty());
        assert!(shelf.unpack(&archive, &v("1.3.0"), &owner.keys(), &mut quiet()).is_ok());
    }

    #[test]
    fn version_spoiled_on_disk_is_noticed() {
        let (t, owner) = (Temp::new(), Owner::new());
        let shelf = Shelf::new(&t);
        let archive = Archive::new("1.3.0", &owner, FILES).save(&t.join("a.zip"));
        shelf.unpack(&archive, &v("1.3.0"), &owner.keys(), &mut quiet()).unwrap();
        let file = shelf.folder(&v("1.3.0")).join("server/_internal/python.dll");
        fs::write(&file, b"pythoN").unwrap();
        assert!(matches!(shelf.check(&v("1.3.0"), &owner.keys(), &mut quiet()), Err(Trouble::Damaged(f)) if f.ends_with("python.dll")));
        fs::remove_file(&file).unwrap(); // так поступает антивирус
        assert!(matches!(shelf.check(&v("1.3.0"), &owner.keys(), &mut quiet()), Err(Trouble::Damaged(_))));
        shelf.unpack(&archive, &v("1.3.0"), &owner.keys(), &mut quiet()).unwrap(); // повторная загрузка чинит
        assert!(shelf.check(&v("1.3.0"), &owner.keys(), &mut quiet()).is_ok());
    }

    #[test]
    fn unchanged_files_do_not_take_space_twice_and_versions_stay_independent() {
        let (t, owner) = (Temp::new(), Owner::new());
        let (shelf, keys) = (Shelf::new(&t), owner.keys());
        let new: &[(&str, &[u8])] = &[(WINDOW, b"new window"), ("server/_internal/python.dll", b"python")];
        shelf.unpack(&Archive::new("1.2.0", &owner, FILES).save(&t.join("a.zip")), &v("1.2.0"), &keys, &mut quiet()).unwrap();
        shelf.unpack(&Archive::new("1.3.0", &owner, new).save(&t.join("b.zip")), &v("1.3.0"), &keys, &mut quiet()).unwrap();
        let links = |version: &str, file: &str| {
            let out = std::process::Command::new("fsutil").args(["hardlink", "list"]).arg(shelf.folder(&v(version)).join(file)).output().unwrap();
            String::from_utf8_lossy(&out.stdout).lines().count()
        };
        assert_eq!((links("1.3.0", "server/_internal/python.dll"), links("1.3.0", WINDOW)), (2, 1));
        assert!(fs::metadata(shelf.folder(&v("1.3.0")).join(WINDOW)).unwrap().file_size() > 0);
        shelf.remove(&v("1.2.0")).unwrap();
        assert_eq!(shelf.here(), [v("1.3.0")]);
        assert!(shelf.check(&v("1.3.0"), &keys, &mut quiet()).is_ok());
    }

    #[test]
    fn half_made_folders_are_not_versions() {
        let t = Temp::new();
        let shelf = Shelf::new(&t);
        for name in [".1.3.0.part", "1.4.0", "что-то своё"] {
            fs::create_dir_all(t.join("versions").join(name)).unwrap();
        }
        fs::write(t.join("versions/.1.3.0.part").join(WINDOW), b"x").unwrap();
        assert!(shelf.here().is_empty());
    }
}
