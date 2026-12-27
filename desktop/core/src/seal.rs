//! Подпись. Программа верит только тому, что подписал владелец.
//! Вид ключей и подписей тот же, что у Tauri Updater: minisign, завёрнутый в base64.

use base64::{Engine, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};

use crate::{Result, Trouble};

pub struct Keys(Vec<PublicKey>);

fn unwrap(text: &str) -> Option<String> {
    String::from_utf8(STANDARD.decode(text.trim()).ok()?).ok()
}

impl Keys {
    /// Ключи, с которыми собрана программа. Для проб сборка берёт другой ключ из SKALA_UPDATE_KEY.
    pub fn built_in() -> Keys {
        Keys::parse(option_env!("SKALA_UPDATE_KEY").unwrap_or(include_str!("../../updates.pub")))
    }

    /// Ключей может быть два: пока старый меняют на новый.
    pub fn parse(text: &str) -> Keys {
        let lines = text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'));
        Keys(lines.filter_map(|l| PublicKey::decode(&unwrap(l)?).ok()).collect())
    }

    /// Ключа нет: обновления в этой сборке выключены.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn check(&self, data: &[u8], signature: &str) -> Result<()> {
        let signature = unwrap(signature).and_then(|s| Signature::decode(&s).ok()).ok_or(Trouble::Signature)?;
        match self.0.iter().any(|k| k.verify(data, &signature, false).is_ok()) {
            true => Ok(()),
            false => Err(Trouble::Signature),
        }
    }
}

#[cfg(test)]
pub(crate) mod testing {
    use super::*;
    use minisign::{KeyAlgorithm, KeyPair};

    /// Владелец: у него есть закрытый ключ.
    pub struct Owner(KeyPair);

    impl Owner {
        pub fn new() -> Owner {
            Owner(KeyPair::generate_unencrypted_keypair(KeyAlgorithm::Ed25519).unwrap())
        }

        pub fn public(&self) -> String {
            STANDARD.encode(self.0.pk.to_box().unwrap().to_string())
        }

        pub fn keys(&self) -> Keys {
            Keys::parse(&self.public())
        }

        pub fn sign(&self, data: &[u8]) -> String {
            STANDARD.encode(minisign::sign(Some(&self.0.pk), &self.0.sk, data, None, None).unwrap().to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{testing::Owner, *};

    #[test]
    fn only_the_owner_is_believed() {
        let (owner, stranger) = (Owner::new(), Owner::new());
        let keys = owner.keys();
        assert!(keys.check(b"1.2.0", &owner.sign(b"1.2.0")).is_ok());
        assert!(matches!(keys.check(b"1.2.0", &stranger.sign(b"1.2.0")), Err(Trouble::Signature)));
        assert!(matches!(keys.check(b"1.2.1", &owner.sign(b"1.2.0")), Err(Trouble::Signature)));
        for garbage in ["", "не подпись", "0LTQsA=="] {
            assert!(matches!(keys.check(b"1.2.0", garbage), Err(Trouble::Signature)));
        }
    }

    #[test]
    fn two_keys_work_while_one_replaces_the_other() {
        let (old, new) = (Owner::new(), Owner::new());
        let keys = Keys::parse(&format!("# прежний\n{}\n\n# новый\n{}\n", old.public(), new.public()));
        assert!(keys.check(b"x", &old.sign(b"x")).is_ok() && keys.check(b"x", &new.sign(b"x")).is_ok());
    }

    /// Испорченную строку программа пропускает молча. Без этой проверки о ней узнали бы уже у людей: обновления бы не ставились.
    #[test]
    fn every_line_of_the_key_file_is_a_key() {
        let file = include_str!("../../updates.pub");
        let lines = file.lines().filter(|l| !l.trim().is_empty() && !l.starts_with('#')).count();
        assert!(lines > 0, "в updates.pub нет ни одного ключа");
        assert_eq!(Keys::parse(file).0.len(), lines, "в updates.pub есть строка, которая не читается");
    }

    #[test]
    fn without_a_key_nothing_is_believed() {
        let keys = Keys::parse("# пока пусто\n");
        assert!(keys.is_empty());
        assert!(keys.check(b"x", &Owner::new().sign(b"x")).is_err());
    }
}
