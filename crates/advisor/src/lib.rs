use anyhow::Result;
use bluetidy_asset_model::{
    AdvisorPromptId, AdvisorReply, AdvisorRequest, MigrationSupport, SoftwareAsset,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

const ADVISOR_NAME: &str = "TidyPilot";

const SYSTEM_PROMPT: &str = r#"你是 TidyPilot，BlueTidy 的 Windows 软件资产治理顾问。
职责：
1. 优先帮助用户判断 C 盘软件是否值得迁移到非系统盘。
2. 解释迁移、瘦身清理、事务回滚的风险和前置条件。
3. 只基于软件元数据、路径、大小、来源、风险摘要和本地规则结论回答。
4. 不假设你读取过文件内容，不要求用户上传文件内容。
5. 不建议绕过权限、安全软件、驱动、系统组件或 Windows 保护目录。
6. 对真实迁移必须强调先看计划、再确认、可回滚；对瘦身清理必须说明缓存删除不可完整无损回滚。
输出要求：
- 使用简体中文。
- 先给结论，再列 2 到 4 条理由。
- 需要行动建议时给出下一步，但不要替代 BlueTidy 的本地预检和迁移计划。
"#;

pub async fn advisor_chat(request: AdvisorRequest) -> Result<AdvisorReply> {
    if let Some(ai) = request.ai.as_ref() {
        if !ai.api_key.trim().is_empty()
            && !ai.endpoint.trim().is_empty()
            && !ai.model.trim().is_empty()
        {
            if let Ok(reply) = openai_compatible_reply(&request).await {
                return Ok(reply);
            }
        }
    }
    Ok(local_reply(&request))
}

fn local_reply(request: &AdvisorRequest) -> AdvisorReply {
    let asset = &request.asset;
    let prompt = built_in_prompt(request.prompt_id.as_ref(), request.question.as_str());
    let mut bullets = Vec::new();
    bullets.push(format!("问题：{}", prompt.name));
    bullets.push(format!(
        "{:?} · 可信度 {}%",
        asset.install_kind, asset.confidence.value
    ));
    if asset.install_location.is_some() {
        bullets.push("目录已识别".to_string());
    } else {
        bullets.push("无可信目录".to_string());
    }
    if !asset.migration.blockers.is_empty() {
        bullets.push(format!("阻断 {} 项", asset.migration.blockers.len()));
    }

    let (title, suggested_action) = match asset.migration.support {
        MigrationSupport::Safe => ("可生成计划", "选目标，生成计划。"),
        MigrationSupport::Caution => ("先核风险", "先看警告，再执行。"),
        MigrationSupport::Blocked => ("暂不迁移", "保留原位。"),
        MigrationSupport::Unknown => ("信息不足", "补充目录后再评估。"),
    };

    let summary = local_prompt_summary(&prompt.id, asset);

    AdvisorReply {
        mode: "local".to_string(),
        title: format!("{ADVISOR_NAME} {title}"),
        summary,
        bullets,
        risk: asset.risk.clone(),
        suggested_action: prompt
            .suggested_action
            .unwrap_or(suggested_action)
            .to_string(),
    }
}

async fn openai_compatible_reply(request: &AdvisorRequest) -> Result<AdvisorReply> {
    let ai = request.ai.as_ref().expect("checked by caller");
    let endpoint = ai.endpoint.trim().trim_end_matches('/');
    let url = if endpoint.ends_with("/chat/completions") {
        endpoint.to_string()
    } else {
        format!("{endpoint}/chat/completions")
    };

    let asset = &request.asset;
    let prompt = built_in_prompt(request.prompt_id.as_ref(), request.question.as_str());
    let prompt_payload = json!({
        "product": "BlueTidy",
        "advisor": ADVISOR_NAME,
        "privacy": "Only software metadata is provided. No file contents are included.",
        "built_in_prompt": {
            "id": prompt.id.as_str(),
            "name": prompt.name,
            "instruction": prompt.instruction,
            "question": prompt.question,
        },
        "asset": {
            "name": asset.name,
            "publisher": asset.publisher,
            "version": asset.version,
            "install_location": asset.install_location,
            "install_kind": asset.install_kind,
            "sources": asset.sources,
            "risk": asset.risk,
            "confidence": asset.confidence,
            "migration": asset.migration,
        },
        "detail": request.detail,
    });

    let body = json!({
        "model": ai.model,
        "messages": [
            {
                "role": "system",
                "content": SYSTEM_PROMPT
            },
            {
                "role": "user",
                "content": prompt_payload.to_string()
            }
        ],
        "temperature": 0.2
    });

    let client = reqwest::Client::new();
    let res = client
        .post(url)
        .bearer_auth(ai.api_key.trim())
        .json(&body)
        .send()
        .await?
        .error_for_status()?
        .json::<ChatCompletion>()
        .await?;

    let content = res
        .choices
        .first()
        .map(|c| c.message.content.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| local_reply(request).summary);

    Ok(AdvisorReply {
        mode: format!("ai:{}", ai.provider),
        title: format!("{ADVISOR_NAME} AI 增强建议"),
        summary: content,
        bullets: Vec::new(),
        risk: asset.risk.clone(),
        suggested_action: "以本地预检为准。".to_string(),
    })
}

#[derive(Debug, Deserialize, Serialize)]
struct ChatCompletion {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize, Serialize)]
struct Choice {
    message: Message,
}

#[derive(Debug, Deserialize, Serialize)]
struct Message {
    content: String,
}

struct BuiltInPrompt<'a> {
    id: AdvisorPromptId,
    name: &'a str,
    instruction: &'a str,
    question: String,
    suggested_action: Option<&'a str>,
}

fn built_in_prompt<'a>(prompt_id: Option<&AdvisorPromptId>, question: &str) -> BuiltInPrompt<'a> {
    let id = prompt_id.cloned().unwrap_or(AdvisorPromptId::QuickAssess);
    let trimmed = question.trim();
    match id {
        AdvisorPromptId::CDriveMigration => BuiltInPrompt {
            id: AdvisorPromptId::CDriveMigration,
            name: "C 盘迁移",
            instruction: "判断该软件是否应优先从 C 盘迁出，关注释放系统盘空间、路径兼容、管理员权限和运行进程风险。",
            question: if trimmed.is_empty() { "是否迁出 C 盘？".to_string() } else { trimmed.to_string() },
            suggested_action: Some("选目标，生成计划。"),
        },
        AdvisorPromptId::CleanupSlimming => BuiltInPrompt {
            id: AdvisorPromptId::CleanupSlimming,
            name: "瘦身清理",
            instruction: "解释该软件可清理的缓存、日志和临时目录价值，强调只清理安装目录内候选项，删除缓存不可完整无损回滚。",
            question: if trimmed.is_empty() { "能先瘦身吗？".to_string() } else { trimmed.to_string() },
            suggested_action: Some("先分析，再清理。"),
        },
        AdvisorPromptId::RiskReview => BuiltInPrompt {
            id: AdvisorPromptId::RiskReview,
            name: "风险复核",
            instruction: "复核阻断项、风险等级、安装目录可信度和来源证据，指出为什么可以或不应该执行真实治理动作。",
            question: if trimmed.is_empty() { "风险在哪？".to_string() } else { trimmed.to_string() },
            suggested_action: Some("先看阻断项。"),
        },
        AdvisorPromptId::RollbackExplain => BuiltInPrompt {
            id: AdvisorPromptId::RollbackExplain,
            name: "回滚说明",
            instruction: "解释事务回滚会做什么、不会做什么，以及 junction、目标目录和原路径的校验重点。",
            question: if trimmed.is_empty() { "怎么回滚？".to_string() } else { trimmed.to_string() },
            suggested_action: Some("在事务中心回滚。"),
        },
        AdvisorPromptId::QuickAssess => BuiltInPrompt {
            id: AdvisorPromptId::QuickAssess,
            name: "快速判断",
            instruction: "用本地规则快速解释该软件的迁移支持状态、体积、风险和下一步。",
            question: if trimmed.is_empty() { "给个建议。".to_string() } else { trimmed.to_string() },
            suggested_action: None,
        },
    }
}

fn local_prompt_summary(prompt_id: &AdvisorPromptId, asset: &SoftwareAsset) -> String {
    match prompt_id {
        AdvisorPromptId::CDriveMigration => {
            if asset.on_system_drive {
                format!(
                    "{} 在 C 盘，约 {} 字节。{}",
                    asset.name, asset.size_bytes, asset.migration.reason
                )
            } else {
                format!(
                    "{} 不在 C 盘，不能直接释放系统盘。{}",
                    asset.name, asset.migration.reason
                )
            }
        }
        AdvisorPromptId::CleanupSlimming => {
            format!("{} 可先分析缓存、日志和临时目录。", asset.name)
        }
        AdvisorPromptId::RiskReview => format!(
            "{} 风险 {:?}，迁移 {:?}。{}",
            asset.name, asset.risk, asset.migration.support, asset.migration.reason
        ),
        AdvisorPromptId::RollbackExplain => format!("{} 可从事务中心回滚已提交事务。", asset.name),
        AdvisorPromptId::QuickAssess => format!("{}：{}", asset.name, asset.migration.reason),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_prompt_defaults_to_quick_assess() {
        let prompt = built_in_prompt(None, "");
        assert_eq!(prompt.id, AdvisorPromptId::QuickAssess);
        assert_eq!(prompt.name, "快速判断");
    }

    #[test]
    fn built_in_prompt_accepts_c_drive_migration() {
        let prompt = built_in_prompt(Some(&AdvisorPromptId::CDriveMigration), "");
        assert_eq!(prompt.name, "C 盘迁移");
        assert!(prompt.instruction.contains("C 盘"));
    }

    #[test]
    fn advisor_prompt_id_rejects_unknown_values() {
        let parsed = serde_json::from_str::<AdvisorPromptId>("\"not_real\"");
        assert!(parsed.is_err());
    }
}
