use super::{ActionTexts, Message, Noun, OfflineTexts, ShareTexts, SignInTexts, Texts};

pub(super) const TEXTS: Texts = Texts {
    actions: ActionTexts {
        back: "返回 Antre",
        open: "開啟 Antre",
        retry: "重試",
        continue_setup: "繼續設定",
    },
    not_found: Message {
        title: "找不到頁面",
        paragraphs: &["此網址沒有內容。它可能已變更，或輸入有誤。"],
    },
    server_error: Message {
        title: "發生錯誤",
        paragraphs: &["Antre 無法顯示此頁面。請重試。如果問題持續發生，請查看伺服器日誌。"],
    },
    setup_required: Message {
        title: "首次設定",
        paragraphs: &[
            "此 Antre 尚未設定。要在這裡完成設定，你需要伺服器啟動時顯示的一次性設定碼。",
            "使用 Docker Compose 時，可用此指令查看：",
            "`docker compose logs antre`",
        ],
    },
    setup_required_note: "無法進入已設定好的 Antre？在其所在機器上執行 `antre auth reset-password` 即可恢復存取。請勿在新的 Antre 上使用。",
    offline: OfflineTexts {
        message: Message {
            title: "你已離線",
            paragraphs: &[
                "Antre 需要網路連線才能聯絡你的代理。你的對話安全地保存在伺服器上，重新連線後即可繼續。",
            ],
        },
        still_offline: "仍處於離線狀態。",
        back_online: "已恢復連線。正在重新連線…",
    },
    sign_in: SignInTexts {
        done: Message {
            title: "登入成功",
            paragraphs: &["Antre 已連線到該服務。你可以關閉此視窗。"],
        },
        failed_title: "登入失敗",
        refused: "對方服務沒有授予存取權限。",
        incomplete: "對方服務的回應不完整。",
        expired: "此次登入已過期，或已被使用。",
        not_finished: "Antre 無法完成此次登入。它可能已過期，或已被使用。",
        start_again: "請返回 Antre 重新登入。",
    },
    share_not_found: Message {
        title: "找不到對話",
        paragraphs: &["此連結不完整，或對話已停止分享。請向傳送者索取新的連結。"],
    },
    share: ShareTexts {
        view: Noun {
            one: "次瀏覽",
            many: "次瀏覽",
        },
        message: Noun {
            one: "則訊息",
            many: "則訊息",
        },
        conversation: "分享的對話",
        public: "公開連結",
        private: "私密連結",
        theme: "主題",
        light_theme: "淺色主題",
        system_theme: "系統主題",
        dark_theme: "深色主題",
        user: "使用者",
        tool: "工具",
        done: "已完成",
        failed: "失敗",
        reasoning: "推理",
        empty: "此對話沒有可顯示的訊息。",
        image: "分享的圖片",
        open_image: "開啟圖片",
        close_image: "關閉圖片",
        play: "播放",
        pause: "暫停",
        copy_code: "複製程式碼",
        copy: "複製",
        copied: "已複製",
        copy_failed: "瀏覽器拒絕了複製。請選取文字後自行複製。",
        footer: "取得你的 AI 助理：",
    },
};
