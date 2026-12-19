use super::{ActionTexts, Message, Noun, OfflineTexts, ShareTexts, SignInTexts, Texts};

pub(super) const TEXTS: Texts = Texts {
    actions: ActionTexts {
        back: "返回 Antre",
        open: "打开 Antre",
        retry: "重试",
        continue_setup: "继续设置",
    },
    not_found: Message {
        title: "找不到页面",
        paragraphs: &["此地址没有内容。它可能已更改，或输入有误。"],
    },
    server_error: Message {
        title: "出错了",
        paragraphs: &["Antre 无法显示此页面。请重试。如果问题持续出现，请查看服务器日志。"],
    },
    setup_required: Message {
        title: "首次设置",
        paragraphs: &[
            "此 Antre 尚未设置。要在这里完成设置，你需要服务器启动时显示的一次性设置码。",
            "使用 Docker Compose 时，可用此命令查看：",
            "`docker compose logs antre`",
        ],
    },
    setup_required_note: "无法进入已设置好的 Antre？在其所在机器上运行 `antre auth reset-password` 即可恢复访问。请勿在新的 Antre 上使用。",
    offline: OfflineTexts {
        message: Message {
            title: "你已离线",
            paragraphs: &[
                "Antre 需要网络连接才能联系你的代理。你的对话安全地保存在服务器上，重新连接后即可继续。",
            ],
        },
        still_offline: "仍处于离线状态。",
        back_online: "已恢复在线。正在重新连接…",
    },
    sign_in: SignInTexts {
        done: Message {
            title: "登录成功",
            paragraphs: &["Antre 已连接到该服务。你可以关闭此窗口。"],
        },
        failed_title: "登录失败",
        refused: "对方服务没有授予访问权限。",
        incomplete: "对方服务的响应不完整。",
        expired: "此次登录已过期，或已被使用。",
        not_finished: "Antre 无法完成此次登录。它可能已过期，或已被使用。",
        start_again: "请返回 Antre 重新登录。",
    },
    share_not_found: Message {
        title: "找不到对话",
        paragraphs: &["此链接不完整，或对话已停止分享。请向发送者索取新的链接。"],
    },
    share: ShareTexts {
        view: Noun {
            one: "次查看",
            many: "次查看",
        },
        message: Noun {
            one: "条消息",
            many: "条消息",
        },
        conversation: "共享的对话",
        public: "公开链接",
        private: "私密链接",
        theme: "主题",
        light_theme: "浅色主题",
        system_theme: "跟随系统",
        dark_theme: "深色主题",
        user: "用户",
        tool: "工具",
        done: "已完成",
        failed: "失败",
        reasoning: "推理",
        empty: "此对话没有可显示的消息。",
        image: "共享的图片",
        open_image: "打开图片",
        close_image: "关闭图片",
        play: "播放",
        pause: "暂停",
        copy_code: "复制代码",
        copy: "复制",
        copied: "已复制",
        copy_failed: "浏览器拒绝了复制。请选中文本后自行复制。",
        footer: "获取你的 AI 助手：",
    },
};
