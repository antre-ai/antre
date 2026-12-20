//! Disk space used by the container engine.

use {serde::Serialize, serde_json::Value};

use {
    super::containers::{OCI_COMPATIBLE_CLIS, is_cli_available},
    crate::{Result, error::Error},
};

/// Disk usage summary from the container runtime.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ContainerDiskUsage {
    pub containers_total: u64,
    pub containers_active: u64,
    pub containers_size_bytes: u64,
    pub containers_reclaimable_bytes: u64,
    pub images_total: u64,
    pub images_active: u64,
    pub images_size_bytes: u64,
}

/// Query container runtime disk usage: Apple Container first, then Docker and
/// Podman. An error when no engine gives numbers that can be read.
pub async fn container_disk_usage() -> Result<ContainerDiskUsage> {
    let mut failure = None;
    if is_cli_available("container") {
        match query("container", "json", parse_apple).await {
            Ok(usage) => return Ok(usage),
            Err(error) => failure = Some(error),
        }
    }
    match oci_disk_usage(OCI_COMPATIBLE_CLIS).await {
        Ok(Some(usage)) => Ok(usage),
        Ok(None) => {
            Err(failure
                .unwrap_or_else(|| Error::message("no container CLI available for disk usage")))
        },
        Err(error) => Err(error),
    }
}

/// `None` when no CLI of `clis` is installed.
async fn oci_disk_usage(clis: &[&str]) -> Result<Option<ContainerDiskUsage>> {
    let mut failure = None;
    for cli in clis {
        if !is_cli_available(cli) {
            continue;
        }
        match query(cli, "{{json .}}", parse_oci).await {
            Ok(usage) => return Ok(Some(usage)),
            Err(error) => failure = Some(error),
        }
    }
    failure.map_or(Ok(None), Err)
}

async fn query(
    cli: &str,
    format: &str,
    parse: fn(&str) -> Option<ContainerDiskUsage>,
) -> Result<ContainerDiskUsage> {
    let output = tokio::process::Command::new(cli)
        .args(["system", "df", "--format", format])
        .output()
        .await?;
    if !output.status.success() {
        return Err(Error::message(format!(
            "{cli} system df failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    parse(&String::from_utf8_lossy(&output.stdout))
        .ok_or_else(|| Error::message(format!("could not read the answer of {cli} system df")))
}

fn parse_apple(stdout: &str) -> Option<ContainerDiskUsage> {
    let json: Value = serde_json::from_str(stdout).ok()?;
    let number = |kind: &str, field: &str| json.get(kind)?.get(field)?.as_u64();
    Some(ContainerDiskUsage {
        containers_total: number("containers", "total")?,
        containers_active: number("containers", "active")?,
        containers_size_bytes: number("containers", "sizeInBytes")?,
        containers_reclaimable_bytes: number("containers", "reclaimable")?,
        images_total: number("images", "total")?,
        images_active: number("images", "active")?,
        images_size_bytes: number("images", "sizeInBytes")?,
    })
}

/// One JSON object per line and type. Docker writes every value as text, with
/// rounded sizes; Podman has numbers, in `Total`, `RawSize` and
/// `RawReclaimable`.
fn parse_oci(stdout: &str) -> Option<ContainerDiskUsage> {
    let rows: Vec<Value> = stdout
        .lines()
        .filter_map(|line| serde_json::from_str(line.trim()).ok())
        .collect();
    let row = |kind: &str| rows.iter().find(|row| row["Type"] == kind);
    let (containers, images) = (row("Containers")?, row("Images")?);
    Some(ContainerDiskUsage {
        containers_total: count(containers, &["TotalCount", "Total"])?,
        containers_active: count(containers, &["Active"])?,
        containers_size_bytes: size(containers, &["RawSize", "Size"])?,
        containers_reclaimable_bytes: size(containers, &["RawReclaimable", "Reclaimable"])?,
        images_total: count(images, &["TotalCount", "Total"])?,
        images_active: count(images, &["Active"])?,
        images_size_bytes: size(images, &["RawSize", "Size"])?,
    })
}

fn count(row: &Value, fields: &[&str]) -> Option<u64> {
    let value = fields.iter().find_map(|field| row.get(field))?;
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

fn size(row: &Value, fields: &[&str]) -> Option<u64> {
    let value = fields.iter().find_map(|field| row.get(field))?;
    value.as_u64().or_else(|| parse_size(value.as_str()?))
}

/// Bytes of a size as Docker writes it: `1.2GB`, or `500MB (40%)`.
fn parse_size(text: &str) -> Option<u64> {
    let text = text.split(" (").next()?.trim();
    let unit_at = text.find(|c: char| c.is_ascii_alphabetic())?;
    let (number, unit) = text.split_at(unit_at);
    let power = match unit {
        "B" => 0,
        "kB" | "KB" => 1,
        "MB" => 2,
        "GB" => 3,
        "TB" => 4,
        "PB" => 5,
        _ => return None,
    };
    let number: f64 = number.trim().parse().ok()?;
    (number >= 0.0).then(|| (number * 1000_f64.powi(power)).round() as u64)
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_text_values_of_docker_are_read() {
        let usage = parse_oci(concat!(
            r#"{"Active":"1","Reclaimable":"500MB (41%)","Size":"1.2GB","TotalCount":"5","Type":"Images"}"#,
            "\n",
            r#"{"Active":"2","Reclaimable":"0B (0%)","Size":"12.5kB","TotalCount":"3","Type":"Containers"}"#,
            "\n",
            r#"{"Active":"0","Reclaimable":"0B","Size":"0B","TotalCount":"0","Type":"Local Volumes"}"#,
            "\n",
        ))
        .unwrap();
        assert_eq!(usage, ContainerDiskUsage {
            containers_total: 3,
            containers_active: 2,
            containers_size_bytes: 12_500,
            containers_reclaimable_bytes: 0,
            images_total: 5,
            images_active: 1,
            images_size_bytes: 1_200_000_000,
        });
    }

    #[test]
    fn the_numbers_of_podman_are_read() {
        let usage = parse_oci(concat!(
            r#"{"Type":"Images","Total":4,"Active":1,"RawSize":2048,"RawReclaimable":1024,"Size":"2.048kB"}"#,
            "\n",
            r#"{"Type":"Containers","Total":2,"Active":1,"RawSize":512,"RawReclaimable":256,"Size":"512B"}"#,
        ))
        .unwrap();
        assert_eq!((usage.images_total, usage.images_size_bytes), (4, 2048));
        assert_eq!(usage.containers_size_bytes, 512);
        assert_eq!(usage.containers_reclaimable_bytes, 256);
    }

    #[test]
    fn values_that_cannot_be_read_are_not_zero() {
        assert_eq!(parse_oci(""), None);
        assert_eq!(
            parse_oci(concat!(
                r#"{"Type":"Images","TotalCount":"1","Active":"1","Size":"much"}"#,
                "\n",
                r#"{"Type":"Containers","TotalCount":"1","Active":"1","Size":"1B","Reclaimable":"0B"}"#,
            )),
            None
        );
        assert_eq!(
            parse_apple(r#"{"containers": {"total": 1}, "images": {}}"#),
            None
        );
        for text in ["", "12", "GB", "3XB", "-1B"] {
            assert_eq!(parse_size(text), None, "{text}");
        }
    }

    // `git` stands for an engine that is installed and fails.
    #[tokio::test]
    async fn an_engine_that_fails_is_an_error_and_a_missing_one_is_none() {
        assert!(oci_disk_usage(&["git"]).await.is_err());
        assert_eq!(
            oci_disk_usage(&["antre-no-such-engine"]).await.unwrap(),
            None
        );
    }
}
