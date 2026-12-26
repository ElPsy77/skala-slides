//! Список версий, который лежит в выпуске на GitHub. Подписан владельцем целиком.

use semver::Version;
use serde::{Deserialize, Serialize};

use crate::{Result, Trouble, seal::Keys};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    /// Проверенные версии. Так у всех, кто не выбрал другое.
    #[default]
    Stable,
    /// Последняя успешная сборка.
    Beta,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Release {
    pub version: Version,
    pub channel: Channel,
    /// Год-месяц-день.
    pub date: String,
    pub notes: String,
    pub size: u64,
    pub sha256: String,
    /// Какие презентации умеет читать эта версия.
    pub data: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Feed {
    /// Растёт с каждым выпуском: по нему видно, что вместо нового списка подсунули старый.
    pub number: u64,
    pub releases: Vec<Release>,
}

/// Список и его подпись одним файлом: иначе между заменой двух файлов они разошлись бы.
#[derive(Deserialize)]
struct Sealed {
    list: String,
    signature: String,
}

impl Feed {
    pub fn open(text: &str, keys: &Keys) -> Result<Feed> {
        let sealed: Sealed = serde_json::from_str(text).map_err(|_| Trouble::Damaged("список версий".into()))?;
        keys.check(sealed.list.as_bytes(), &sealed.signature)?;
        serde_json::from_str(&sealed.list).map_err(|_| Trouble::Damaged("список версий".into()))
    }

    pub fn find(&self, version: &Version) -> Option<&Release> {
        self.releases.iter().find(|r| r.version == *version)
    }

    /// Самая новая версия канала, если она новее нынешней и не подвела в прошлый раз.
    /// Пробный канал видит и обычные версии: обычная 1.3.0 новее пробной 1.3.0-beta.5.
    pub fn newer(&self, now: &Version, channel: Channel, failed: &[Version]) -> Option<&Release> {
        self.releases
            .iter()
            .filter(|r| r.version > *now && (channel == Channel::Beta || r.channel == Channel::Stable) && !failed.contains(&r.version))
            .max_by(|a, b| a.version.cmp(&b.version))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seal::testing::Owner;

    fn release(version: &str) -> Release {
        let version: Version = version.parse().unwrap();
        let channel = if version.pre.is_empty() { Channel::Stable } else { Channel::Beta };
        Release { version, channel, date: "2026-12-27".into(), notes: "Что нового".into(), size: 1, sha256: "0".repeat(64), data: 1 }
    }

    fn feed(versions: &[&str]) -> Feed {
        Feed { number: 1, releases: versions.iter().map(|v| release(v)).collect() }
    }

    fn sealed(list: &str, signature: &str) -> String {
        serde_json::json!({ "list": list, "signature": signature }).to_string()
    }

    fn newer(f: &Feed, now: &str, channel: Channel, failed: &[&str]) -> Option<String> {
        let failed: Vec<Version> = failed.iter().map(|v| v.parse().unwrap()).collect();
        f.newer(&now.parse().unwrap(), channel, &failed).map(|r| r.version.to_string())
    }

    #[test]
    fn list_is_read_only_with_the_owners_signature() {
        let owner = Owner::new();
        let list = serde_json::to_string(&feed(&["1.2.0"])).unwrap();
        assert_eq!(Feed::open(&sealed(&list, &owner.sign(list.as_bytes())), &owner.keys()).unwrap(), feed(&["1.2.0"]));
        let forged = list.replace("1.2.0", "9.9.9");
        assert!(matches!(Feed::open(&sealed(&forged, &owner.sign(list.as_bytes())), &owner.keys()), Err(Trouble::Signature)));
        assert!(matches!(Feed::open("<html>404</html>", &owner.keys()), Err(Trouble::Damaged(_))));
    }

    #[test]
    fn stable_channel_never_offers_a_trial_version() {
        let f = feed(&["1.2.0", "1.2.1-beta.3", "1.2.1-beta.12"]);
        assert_eq!(newer(&f, "1.2.0", Channel::Stable, &[]), None);
        assert_eq!(newer(&f, "1.2.0", Channel::Beta, &[]).as_deref(), Some("1.2.1-beta.12"));
        assert_eq!(newer(&f, "1.1.0", Channel::Stable, &[]).as_deref(), Some("1.2.0"));
    }

    #[test]
    fn trial_channel_moves_on_to_the_finished_version() {
        let f = feed(&["1.2.1-beta.12", "1.2.1"]);
        assert_eq!(newer(&f, "1.2.1-beta.12", Channel::Beta, &[]).as_deref(), Some("1.2.1"));
        assert_eq!(newer(&f, "1.2.1", Channel::Beta, &[]), None);
    }

    #[test]
    fn version_that_failed_here_is_not_offered_again() {
        let f = feed(&["1.2.0", "1.2.1", "1.2.2"]);
        assert_eq!(newer(&f, "1.2.0", Channel::Stable, &["1.2.2"]).as_deref(), Some("1.2.1"));
    }
}
