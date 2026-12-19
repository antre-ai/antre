use super::{ActionTexts, Message, Noun, OfflineTexts, ShareTexts, SignInTexts, Texts};

pub(super) const TEXTS: Texts = Texts {
    actions: ActionTexts {
        back: "Back to Antre",
        open: "Open Antre",
        retry: "Try again",
        continue_setup: "Continue the setup",
    },
    not_found: Message {
        title: "Page not found",
        paragraphs: &["Nothing lives at this address. It may have moved, or contain a typo."],
    },
    server_error: Message {
        title: "Something went wrong",
        paragraphs: &[
            "Antre could not show this page. Try again. If it keeps happening, look at the logs of the server.",
        ],
    },
    setup_required: Message {
        title: "First-time setup",
        paragraphs: &[
            "This Antre is not set up yet. To finish from here, you need the one-time setup code that the server printed when it started.",
            "With Docker Compose, this command shows it:",
            "`docker compose logs antre`",
        ],
    },
    setup_required_note: "Locked out of an Antre that was already set up? On its machine, `antre auth reset-password` lets you back in. Do not use it on a new one.",
    offline: OfflineTexts {
        message: Message {
            title: "You’re offline",
            paragraphs: &[
                "Antre needs a connection to reach your agents. Your conversations are safe on the server and will be here when you reconnect.",
            ],
        },
        still_offline: "Still offline.",
        back_online: "Back online. Reconnecting…",
    },
    sign_in: SignInTexts {
        done: Message {
            title: "Sign-in complete",
            paragraphs: &["Antre is now connected to this service. You can close this window."],
        },
        failed_title: "Sign-in failed",
        refused: "The other service did not give access.",
        incomplete: "The answer of the other service is incomplete.",
        expired: "This sign-in has expired, or was already used.",
        not_finished: "Antre could not finish this sign-in. It may have expired, or was already used.",
        start_again: "Go back to Antre and start the sign-in again.",
    },
    share_not_found: Message {
        title: "Conversation not found",
        paragraphs: &[
            "This link is incomplete, or the conversation is no longer shared. Ask the person who sent it for a new one.",
        ],
    },
    share: ShareTexts {
        view: Noun {
            one: "view",
            many: "views",
        },
        message: Noun {
            one: "message",
            many: "messages",
        },
        conversation: "Shared conversation",
        public: "Public link",
        private: "Private link",
        theme: "Theme",
        light_theme: "Light theme",
        system_theme: "System theme",
        dark_theme: "Dark theme",
        user: "User",
        tool: "Tool",
        done: "Done",
        failed: "Failed",
        reasoning: "Reasoning",
        empty: "This conversation has no message to show.",
        image: "Shared image",
        open_image: "Open the image",
        close_image: "Close the image",
        play: "Play",
        pause: "Pause",
        copy_code: "Copy code",
        copy: "Copy",
        copied: "Copied",
        copy_failed: "The browser refused to copy. Select the text and copy it yourself.",
        footer: "Get your AI assistant at",
    },
};
