use super::{ActionTexts, Message, Noun, OfflineTexts, ShareTexts, SignInTexts, Texts};

pub(super) const TEXTS: Texts = Texts {
    actions: ActionTexts {
        back: "Retour à Antre",
        open: "Ouvrir Antre",
        retry: "Réessayer",
        continue_setup: "Continuer la configuration",
    },
    not_found: Message {
        title: "Page introuvable",
        paragraphs: &[
            "Il n’y a rien à cette adresse. Elle a peut-être changé, ou contient une faute de frappe.",
        ],
    },
    server_error: Message {
        title: "Une erreur est survenue",
        paragraphs: &[
            "Antre n’a pas pu afficher cette page. Réessayez. Si cela se répète, consultez les journaux.",
        ],
    },
    setup_required: Message {
        title: "Première configuration",
        paragraphs: &[
            "Antre n’est pas encore configuré. Pour continuer ici, il vous faut le code de configuration à usage unique affiché à son démarrage.",
            "Avec Docker Compose, cette commande l’affiche\u{a0}:",
            "`docker compose logs antre`",
        ],
    },
    setup_required_note: "Antre était déjà configuré et vous n’y avez plus accès\u{a0}? Sur sa machine, `antre auth reset-password` vous redonne l’accès. Ne l’utilisez pas sur une nouvelle installation.",
    offline: OfflineTexts {
        message: Message {
            title: "Vous êtes hors ligne",
            paragraphs: &[
                "Antre a besoin d’une connexion pour joindre vos agents. Vos conversations sont en sécurité dans Antre et vous attendent à votre retour en ligne.",
            ],
        },
        still_offline: "Toujours hors ligne.",
        back_online: "De nouveau en ligne. Reconnexion…",
    },
    sign_in: SignInTexts {
        done: Message {
            title: "Connexion réussie",
            paragraphs: &[
                "Antre est maintenant connecté à ce service. Vous pouvez fermer cette fenêtre.",
            ],
        },
        failed_title: "La connexion a échoué",
        refused: "L’autre service n’a pas donné l’accès.",
        incomplete: "La réponse de l’autre service est incomplète.",
        expired: "Cette connexion a expiré, ou a déjà servi.",
        not_finished: "Antre n’a pas pu terminer cette connexion. Elle a peut-être expiré, ou déjà servi.",
        start_again: "Retournez dans Antre et recommencez la connexion.",
    },
    share_not_found: Message {
        title: "Conversation introuvable",
        paragraphs: &[
            "Ce lien est incomplet, ou la conversation n’est plus partagée. Demandez-en un nouveau à la personne qui vous l’a envoyé.",
        ],
    },
    share: ShareTexts {
        view: Noun {
            one: "vue",
            many: "vues",
        },
        message: Noun {
            one: "message",
            many: "messages",
        },
        conversation: "Conversation partagée",
        public: "Lien public",
        private: "Lien privé",
        theme: "Thème",
        light_theme: "Thème clair",
        system_theme: "Thème système",
        dark_theme: "Thème sombre",
        user: "Utilisateur",
        tool: "Outil",
        done: "Terminé",
        failed: "Échec",
        reasoning: "Réflexion",
        empty: "Cette conversation n’a aucun message à afficher.",
        image: "Image partagée",
        open_image: "Ouvrir l’image",
        close_image: "Fermer l’image",
        play: "Lire",
        pause: "Mettre en pause",
        copy_code: "Copier le code",
        copy: "Copier",
        copied: "Copié",
        copy_failed: "Le navigateur a refusé la copie. Sélectionnez le texte et copiez-le vous-même.",
        footer: "Votre assistant IA vous attend sur",
    },
};
