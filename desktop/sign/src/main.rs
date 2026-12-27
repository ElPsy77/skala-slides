//! Подписывает выпуски. Закрытый ключ берёт из переменной SKALA_SIGN_KEY, пароль к нему из SKALA_SIGN_PASSWORD:
//! на GitHub они лежат в секретах. Ключ создаёт владелец командой `tauri signer generate`, вид у ключей общий.
//!
//!     skala-sign file <файл>                          положит рядом <файл>.sig
//!     skala-sign feed <прежний> <выпуск.json> <новый>  добавит выпуск в список версий и подпишет его
//!     skala-sign trial-key                            пробный ключ без пароля: только для проверок на своём компьютере

use std::{env, error::Error, fs, process::ExitCode};

use base64::{Engine, engine::general_purpose::STANDARD};
use minisign::{KeyAlgorithm, KeyPair, SecretKey, SecretKeyBox};
use skala_core::{
    feed::{Feed, Release},
    seal::Keys,
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

struct Owner(SecretKey);

impl Owner {
    fn new(key: &str, password: Option<String>) -> Result<Owner> {
        let text = String::from_utf8(STANDARD.decode(key.trim())?)?;
        let locked = SecretKeyBox::from_string(&text)?;
        // Пароль вводили в терминале одной строкой. Перевод строки на конце появился, когда его вставляли на GitHub.
        let password = password.map(|p| p.trim_end_matches(['\r', '\n']).to_owned());
        Ok(Owner(match password.filter(|p| !p.is_empty()) {
            Some(p) => locked.into_secret_key(Some(p))?,
            None => locked.into_unencrypted_secret_key()?,
        }))
    }

    fn from_env() -> Result<Owner> {
        let key = env::var("SKALA_SIGN_KEY").map_err(|_| "нет ключа: задайте SKALA_SIGN_KEY")?;
        Owner::new(&key, env::var("SKALA_SIGN_PASSWORD").ok())
    }

    fn sign(&self, data: &[u8], what: &str) -> Result<String> {
        let signature = minisign::sign(None, &self.0, data, Some(what), Some("Skala Slides"))?;
        Ok(STANDARD.encode(signature.to_string()))
    }
}

/// Программа проверит подпись ключом, который в неё вшит. Он от другой пары или его забыли вписать:
/// такая версия вышла бы, а обновиться с неё уже никто бы не смог.
fn accepted(signature: String, data: &[u8], keys: &Keys) -> Result<String> {
    match keys.check(data, &signature) {
        Ok(()) => Ok(signature),
        Err(_) => Err("закрытый ключ не подходит к открытому из desktop/updates.pub. Программа с таким выпуском не смогла бы обновляться".into()),
    }
}

/// Новый выпуск встаёт первым, прежние остаются: старые версии не исчезают из истории.
fn add(mut feed: Feed, release: Release) -> Result<Feed> {
    match feed.find(&release.version) {
        Some(same) if same.sha256 == release.sha256 => return Ok(feed), // этот самый архив: выпуск повторяют после сбоя
        Some(_) => return Err(format!("версия {} уже выпущена, выпускать её второй раз нельзя", release.version).into()),
        None => {}
    }
    feed.number += 1;
    feed.releases.insert(0, release);
    Ok(feed)
}

fn seal(feed: &Feed, owner: &Owner) -> Result<String> {
    let list = serde_json::to_string(feed)?;
    let signature = owner.sign(list.as_bytes(), &format!("versions {}", feed.number))?;
    Ok(serde_json::json!({ "list": list, "signature": signature }).to_string())
}

fn run(args: &[&str]) -> Result<()> {
    match args {
        ["file", path] => {
            let data = fs::read(path)?;
            let signature = Owner::from_env()?.sign(&data, path)?;
            fs::write(format!("{path}.sig"), accepted(signature, &data, &Keys::built_in())?)?;
        }
        ["feed", old, release, new] => {
            // Прежний список обязан быть нашим. Нет его: это первый выпуск.
            let known = if old.is_empty() { Feed::default() } else { Feed::open(&fs::read_to_string(old)?, &Keys::built_in())? };
            let feed = add(known, serde_json::from_str(&fs::read_to_string(release)?)?)?;
            fs::write(new, seal(&feed, &Owner::from_env()?)?)?;
            println!("список версий № {}: {} выпусков", feed.number, feed.releases.len());
        }
        ["trial-key"] => {
            let pair = KeyPair::generate_unencrypted_keypair(KeyAlgorithm::Ed25519)?;
            println!("{}\n{}", STANDARD.encode(pair.sk.to_box(None)?.to_string()), STANDARD.encode(pair.pk.to_box()?.to_string()));
        }
        _ => return Err("skala-sign file <файл> | feed <прежний> <выпуск.json> <новый> | trial-key".into()),
    }
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    match run(&args.iter().map(String::as_str).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(password: &str) -> (Owner, Keys) {
        let p = KeyPair::generate_encrypted_keypair(KeyAlgorithm::Ed25519, Some(password.into())).unwrap();
        let key = STANDARD.encode(p.sk.to_box(None).unwrap().to_string());
        assert!(Owner::new(&key, Some("не тот".into())).is_err());
        (Owner::new(&key, Some(password.into())).unwrap(), Keys::parse(&STANDARD.encode(p.pk.to_box().unwrap().to_string())))
    }

    fn release(version: &str) -> Release {
        serde_json::from_value(serde_json::json!({ "version": version, "channel": "stable", "date": "2026-12-27", "notes": "", "size": 1, "sha256": "0", "data": 1 })).unwrap()
    }

    #[test]
    fn program_believes_what_the_owner_signed_with_a_password() {
        let (owner, keys) = pair("пароль владельца");
        assert!(keys.check(b"files", &owner.sign(b"files", "files.json").unwrap()).is_ok());
        let feed = add(add(Feed::default(), release("1.2.0")).unwrap(), release("1.3.0")).unwrap();
        let opened = Feed::open(&seal(&feed, &owner).unwrap(), &keys).unwrap();
        assert_eq!((opened.number, opened.releases[0].version.to_string(), opened.releases.len()), (2, "1.3.0".into(), 2));
    }

    #[test]
    fn signature_that_the_program_would_refuse_stops_the_release() {
        let (owner, keys) = pair("пароль владельца");
        let signature = owner.sign(b"files", "files.json").unwrap();
        assert_eq!(accepted(signature.clone(), b"files", &keys).unwrap(), signature);
        let (_, others) = pair("пароль от другого ключа");
        for wrong in [others, Keys::parse("# открытый ключ ещё не вписали")] {
            let refusal = accepted(signature.clone(), b"files", &wrong).unwrap_err();
            assert!(refusal.to_string().contains("updates.pub"), "{refusal}");
        }
    }

    /// Поле секрета на сайте GitHub многострочное: перевод строки легко вставить вместе с паролем.
    #[test]
    fn line_break_pasted_after_the_password_is_not_a_part_of_it() {
        let p = KeyPair::generate_encrypted_keypair(KeyAlgorithm::Ed25519, Some("пароль".into())).unwrap();
        let key = STANDARD.encode(p.sk.to_box(None).unwrap().to_string());
        assert!(Owner::new(&format!("{key}\r\n"), Some("пароль\r\n".into())).is_ok());
    }

    #[test]
    fn one_version_is_never_released_twice() {
        let feed = add(Feed::default(), release("1.2.0")).unwrap();
        let another = Release { sha256: "1".into(), ..release("1.2.0") };
        assert!(add(feed, another).is_err());
    }

    /// Список не загрузился на GitHub, и выпуск повторяют: архив тот же, и он уже внесён.
    #[test]
    fn second_try_with_the_same_archive_changes_nothing() {
        let feed = add(Feed::default(), release("1.2.0")).unwrap();
        assert_eq!(add(feed.clone(), Release { date: "2026-12-28".into(), ..release("1.2.0") }).unwrap(), feed);
    }
}
