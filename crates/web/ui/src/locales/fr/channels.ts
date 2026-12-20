// ── Channels page English strings ────────────────────────────

export default {
	// ── Page & tabs ─────────────────────────────────────────
	title: "Canaux",
	tabs: {
		senders: "Expéditeurs",
	},

	// ── Channel card ────────────────────────────────────────
	card: {
		sessionInfo_one: "{{label}} ({{count}} message)",
		sessionInfo_other: "{{label}} ({{count}} messages)",
		removeConfirm: "Supprimer le canal « {{name}} » ?",
		removeText:
			"Le bot ne répond plus sur {{service}}. Ses identifiants, ses réglages et la liste des personnes autorisées sont supprimés de la base de données d’Antre. Les conversations passées restent.",
		lostWhatsApp:
			"Antre est retiré des appareils connectés de votre téléphone et ses clés d’appairage sont supprimées : pour le réutiliser, il faudra scanner un nouveau code.",
		lostMatrix:
			"Les clés de chiffrement de la session Matrix sont supprimées : les messages que seul Antre pouvait déchiffrer ne seront plus lisibles.",
		removeFromFile:
			"Si le canal est aussi déclaré dans <code>antre.toml</code>, supprimez-le aussi de ce fichier, sinon il reviendra au redémarrage d’Antre.",
		removeButton: "Supprimer le canal",
		removing: "Suppression…",
		removeFailed: "Impossible de supprimer « {{name}} » : {{reason}}",
		statusError: "Échec",
		statusUnknown: "État inconnu",
	},

	// ── What a removal left ──────────────────────────────────
	removal: {
		phoneLinked:
			"Votre téléphone affiche peut-être encore Antre : déconnectez-le dans WhatsApp, sous Réglages › Appareils connectés.",
		sessionOpen:
			"La session {{service}} est peut-être encore ouverte : déconnectez Antre depuis une autre application {{service}}, dans la liste de vos sessions.",
		sessionKept:
			"La session {{service}} reste ouverte, car son jeton d’accès vient d’une autre application. Si rien d’autre ne l’utilise, déconnectez-la depuis cette application.",
		filesKept:
			"Certains de ses fichiers sont encore sur la machine qui héberge Antre. Les détails disent lesquels, et pourquoi.",
		settingsKept:
			"Ses réglages n’ont pas pu être supprimés : le canal reviendra au redémarrage d’Antre. Supprimez-le alors de nouveau.",
	},

	// ── Senders tab ─────────────────────────────────────────
	senders: {
		accountLabel: "Canal",
		noMessagesYet: "Personne n’a encore écrit sur ce canal.",
		connectFirst: "Connectez d’abord un canal. Les personnes qui lui écrivent apparaîtront ici.",
		loadFailed: "Impossible de charger les expéditeurs",
		colSender: "Expéditeur",
		colUsername: "Nom d’utilisateur",
		colMessages: "Messages",
		colLastSeen: "Dernière activité",
		colStatus: "État",
		colAction: "Action",
		waiting: "En attente d’approbation",
		codeHint:
			"Une personne en attente d’approbation doit saisir un code. Donnez-lui celui qui s’affiche ici, ou approuvez-la vous-même.",
		copyCode: "Copier le code",
		allowed: "Autorisé",
		denied: "Refusé",
		approve: "Approuver",
		deny: "Refuser",
		deniedToast: "{{name}} ne fait plus partie des personnes autorisées",
		denyFailed: "Impossible de refuser {{name}} : {{reason}}",
		guest: "Invité",
		operator: "Opérateur",
		noOperators:
			"Ce canal n’a pas encore d’opérateur : personne, pas même vous, ne peut y exécuter <code>/sh</code> ni d’autres commandes privilégiées. Approuvez-vous comme opérateur pour les autoriser.",
		approveOperator: "Approuver comme opérateur",
	},

	// ── Add channel modal ───────────────────────────────────
	add: {
		helpHeading: "Comment créer un bot Telegram",
		helpStep2: "Envoyez /newbot et suivez les instructions pour choisir un nom et un nom d’utilisateur",
		botUsernameLabel: "Nom d’utilisateur du bot",
		botUsernamePlaceholder: "ex. mon_assistant_bot",
		botTokenLabel: "Jeton du bot (fourni par @BotFather)",
		connectBtn: "Connecter le bot",
	},

	// ── Edit channel modal ──────────────────────────────────
	edit: {
		saveChangesBtn: "Enregistrer les modifications",
		saveFailed: "Impossible d’enregistrer « {{name}} » : {{reason}}",
		streaming: "Affichage en direct des réponses",
		streamEditLive: "Un message mis à jour en direct",
		replyStyle: "Forme de la réponse",
		topLevel: "Nouveau message",
		inThread: "Réponse dans le fil",
		botName: "Nom du bot (pour la carte d’accueil)",
		welcomeCard: "Carte d’accueil",
		slackEndpointHint:
			"Utilisez le point de terminaison par défaut de Slack, sauf si vous passez par un proxy compatible Slack ou une passerelle de test.",
		ackReactions: "Accuser réception par une réaction",
		ackReactionsHint:
			"Réagir par 👀 à un message privé, ou à un message qui mentionne le bot, quand il arrive, puis par ✅ ou ❌ une fois la réponse terminée.",
		reactionTriggers: "Piloter le bot par des réactions",
		reactionTriggersHint:
			"Par exemple, on réagit à un message par ✅ pour approuver. Pour limiter les emoji acceptés, définissez <code>reaction_trigger_emojis</code> dans la configuration avancée.",
		blockKit: "Réponses mises en forme (Block Kit)",
		blockKitHint:
			"Afficher les réponses avec des titres, des séparateurs et des blocs de code au lieu d’un message brut. Une réponse qui dépasse les limites de Slack est envoyée en texte simple.",
		signalAccount: "Compte Signal",
		keepExisting: "Laissez vide pour garder la valeur actuelle.",
		agent: "Agent",
		defaultAgent: "(agent par défaut)",
		operators: "Opérateurs",
		operatorsHint:
			"Expéditeurs qui peuvent exécuter <code>/sh</code> et d’autres commandes sur <strong>cette machine</strong>, et lire les sessions et la mémoire d’Antre. C’est comme leur donner votre terminal : n’ajoutez que vous-même, ou une personne en qui vous avez toute confiance. Saisissez les ID exacts des expéditeurs, majuscules et minuscules comprises.",
		operatorPlaceholder: "ID utilisateur exact",
		operatorsSet:
			"Seuls ces expéditeurs peuvent utiliser les commandes privilégiées. Dans un salon partagé avec d’autres personnes, l’agent reste limité pour tout le monde.",
		operatorsNone:
			"Aucun opérateur pour l’instant : aucun expéditeur de ce canal ne peut utiliser les commandes privilégiées, ni accéder à cette machine en privé.",
	},

	// ── Shared form labels ──────────────────────────────────
	form: {
		dmPolicyLabel: "Messages privés",
		dmPolicyOpen: "Tout le monde",
		dmPolicyAllowlist: "Personnes autorisées uniquement",
		dmPolicyDisabled: "Désactivés",
		mentionModeLabel: "Réponses dans les groupes",
		mentionModeMention: "Seulement quand le bot est mentionné",
		mentionModeAlways: "Toujours répondre",
		mentionModeNone: "Ne pas répondre dans les groupes",
		mentionModeNoneRooms: "Ne pas répondre dans les salons",
		mentionModeNoneChannels: "Ne pas répondre dans les canaux Slack",
		defaultModelLabel: "Modèle par défaut",
		dmAllowlistLabel: "Personnes autorisées à écrire en privé",
		enterAdds: "Appuyez sur Entrée après chaque valeur.",
		example: "ex. {{value}}",
		dmAllowlistRecommended: "Personnes autorisées uniquement (recommandé)",
		accountIdRequired: "Saisissez un ID de compte.",
		accountId: "ID du compte",
		connectFailed: "Impossible de connecter le canal.",
		advancedTitle: "Configuration avancée (JSON)",
		advancedHint:
			"Objet JSON facultatif, appliqué par-dessus le formulaire lors de l’enregistrement. Utile pour les réglages de ce canal qui n’ont pas encore de champ.",
		advancedLabel: "JSON à appliquer (facultatif)",
		connected: "Canal connecté",
		connectedDetail: "{{name}} ({{label}}) est maintenant connecté à votre agent.",
		nextSteps: "Étapes suivantes",
		discordInvite:
			"<strong>Inviter le bot sur un serveur :</strong> le lien d’invitation figurait sur l’écran précédent. Vous pouvez aussi en générer un dans le <link>Developer Portal</link>, sous OAuth2 › URL Generator (scope : bot, permissions : Send Messages, Attach Files, Read Message History).",
		discordDm:
			"<strong>Écrire au bot :</strong> cherchez son nom d’utilisateur dans Discord et cliquez sur Message. Votre nom d’utilisateur doit faire partie des personnes autorisées.",
		discordServer: "<strong>Sur un serveur :</strong> mentionnez le bot avec @ pour obtenir une réponse.",
		connectAnother: "Connecter un autre canal",
		storageNoteText:
			"Les canaux ajoutés ou modifiés ici sont enregistrés dans la base de données d’Antre ({{dbPath}}), et non dans antre.toml. Les services proposés ici viennent de [channels].offered dans antre.toml : rechargez cette page après avoir modifié cette liste.",
		advancedNotObject: "La configuration avancée doit être un objet JSON.",
		advancedInvalid: "Le JSON de la configuration avancée n’est pas valide : {{message}}",
		storedConfig: "Configuration enregistrée (lecture seule)",
	},
	matrix: {
		homeserverRequired: "Saisissez l’URL du homeserver.",
		connectTitle: "Connectez un compte Matrix pour le bot",
		stepHomeserver: "Pour un compte matrix.org, gardez le homeserver <code>{{url}}</code>",
		stepPassword:
			"Le mot de passe est le mode par défaut, car les discussions Matrix chiffrées en ont besoin. Un jeton d’accès ne convient qu’aux discussions non chiffrées",
		stepAccountId: "Antre crée l’ID local du compte à partir de l’utilisateur Matrix ou du homeserver",
		homeserverLabel: "URL du homeserver",
		authLabel: "Authentification",
		authPassword: "Mot de passe",
		authAccessToken: "Jeton d’accès",
		ownAccount: "Laisser Antre gérer ce compte Matrix",
		userId: "ID utilisateur Matrix",
		userIdOptional: "ID utilisateur Matrix (facultatif)",
		passwordHelp:
			"Le mot de passe du compte Matrix du bot. Les discussions Matrix chiffrées exigent ce mode, car Antre doit créer et conserver ses propres clés d’appareil Matrix.",
		tokenWhere: "Récupérez le jeton d’accès dans Element : « Paramètres › Aide et À propos › Avancé › Jeton d’accès ».",
		tokenNoEncryption:
			"Un jeton d’accès ne fonctionne pas avec les discussions Matrix chiffrées, car Antre ne peut pas importer les clés de chiffrement privées de l’appareil existant.",
		setupDocs: "Guide de configuration de Matrix",
		deviceName: "Nom de l’appareil (facultatif)",
		roomPolicy: "Salons",
		roomAllowlistOnly: "Salons autorisés uniquement (recommandé)",
		roomAllowlistShort: "Salons autorisés uniquement",
		roomOpen: "Tous les salons rejoints",
		mentionMode: "Réponses dans les salons",
		autoJoin: "Invitations dans des salons",
		autoJoinAlways: "Toujours accepter",
		autoJoinAllowlist: "Si le salon ou l’invitant est autorisé",
		autoJoinOff: "Ne pas accepter automatiquement",
		unknownDm: "Messages privés d’inconnus",
		pinOn: "Demander un code PIN (recommandé)",
		pinOff: "Les refuser sans demander de code PIN",
		pinCooldown: "Délai entre deux codes PIN (secondes)",
		pinHint:
			"Quand les messages privés sont réservés aux personnes autorisées, un code PIN à 6 chiffres est demandé par défaut aux inconnus.",
		dmAllowlist: "Personnes autorisées à écrire en privé (ID Matrix)",
		roomAllowlist: "Salons autorisés (ID ou alias)",
		connect: "Connecter Matrix",
		oidcGuidance:
			"Recommandé pour les homeservers qui utilisent Matrix Authentication Service, comme matrix.org depuis avril 2025. Antre se connecte via votre navigateur : ni mot de passe ni jeton n’est nécessaire.",
		passwordGuidance:
			"Fonctionne avec les discussions Matrix chiffrées. Antre se connecte comme son propre appareil Matrix et garde les clés de chiffrement de cet appareil sur cette machine.",
		tokenGuidance:
			"Ne fonctionne pas avec les discussions Matrix chiffrées. Un jeton d’accès ouvre une session Matrix existante, mais ne donne pas à Antre les clés de chiffrement privées de l’appareil.",
		userIdRequiredForPassword: "Saisissez l’ID utilisateur Matrix pour vous connecter avec un mot de passe.",
		tokenOwnership:
			"Avec un jeton d’accès, vous gérez toujours le compte vous-même : le jeton réutilise une session Matrix existante, et Antre ne contrôle donc pas entièrement le chiffrement du compte.",
		antreOwned:
			"Recommandé pour un compte que seul le bot utilise. Antre met en place la signature croisée et la récupération de ce compte, pour pouvoir vérifier son propre appareil Matrix.",
		userManaged:
			"Vous pouvez ouvrir vous-même ce compte bot dans Element ou une autre application Matrix. Antre ne prend en main ni la signature croisée ni la récupération du compte.",
		accountPassword: "Mot de passe du compte",
		passwordOf: "Le mot de passe du compte Matrix du bot.",
		passwordRequired: "Saisissez le mot de passe.",
		tokenRequired: "Saisissez le jeton d’accès.",
		ownApprovalRequired: "Votre approbation est nécessaire",
		ownManaged: "Géré par Antre",
		ownUserManaged: "Géré par vous dans Element",
		ownBlocked: "Antre n’a pas pu prendre en main ce compte",
		ownApprovalText:
			"Ce compte Matrix peut déjà discuter, mais Matrix demande votre approbation dans le navigateur avant qu’Antre ne puisse gérer son chiffrement.",
		ownPartialText:
			"Ce compte a déjà une sauvegarde sécurisée Matrix incomplète. Terminez-la ou réparez-la dans Element, ou modifiez ce canal et désactivez « Laisser Antre gérer ce compte Matrix ».",
		ownFailedText:
			"Réparez le compte dans Element, ou modifiez ce canal et désactivez « Laisser Antre gérer ce compte Matrix ».",
		ownTokenText:
			"Avec un jeton d’accès, vous gérez toujours le compte vous-même. Pour les discussions Matrix chiffrées, connectez à nouveau ce canal avec OIDC ou un mot de passe, pour qu’Antre crée son propre appareil.",
		ownNeedsAttention: "La configuration de ce compte demande votre attention",
		deviceVerified: "Appareil vérifié par le propriétaire",
		deviceNotVerified: "Appareil pas encore vérifié par le propriétaire",
		retryFailed: "Impossible de relancer la configuration du compte Matrix.",
		retrying: "Nouvelle configuration du compte Matrix…",
		approveStep:
			"Ouvrez la page d’approbation en étant connecté à <strong>{{user}}</strong>, puis approuvez la réinitialisation.",
		checkStep: "Revenez ici et vérifiez à nouveau : Antre termine alors la configuration.",
		homeserverShort: "Homeserver",
		userShort: "Utilisateur Matrix",
		deviceId: "ID de l’appareil",
		deviceNameShort: "Nom de l’appareil",
		openApproval: "Ouvrir la page d’approbation",
		checkAgain: "Vérifier à nouveau",
		thisAccount: "ce compte Matrix",
		crossSigning: "Signature croisée :",
		ready: "prête",
		notReady: "pas prête",
		recovery: "Récupération :",
		recoveryStates: {
			unknown: "inconnue",
			enabled: "activée",
			disabled: "désactivée",
			incomplete: "incomplète",
		},
		accountDetails: "Détails du compte Matrix",
		deviceState: "État de l’appareil de chiffrement : {{state}}",
		verificationStates: {
			unknown: "inconnu",
			verified: "vérifié",
			unverified: "non vérifié",
		},
		verificationPending: "En attente de vérification",
		verifyWith: "Avec {{user}}",
		verifyHint:
			"Envoyez <code>verify yes</code>, <code>verify no</code>, <code>verify show</code> ou <code>verify cancel</code> comme un message normal dans cette même discussion Matrix.",
		stepOidc: "Choisissez comment Antre se connecte. OIDC, le mode par défaut, est le plus simple",
		encryptedNeedsOidc: "Les discussions chiffrées exigent OIDC ou un mot de passe",
		encryptionMore: "Pourquoi, et comment vérifier l’appareil",
		encryptionWhy:
			"Un jeton d’accès réutilise une session Matrix existante sans les clés de chiffrement privées de l’appareil : Antre ne peut donc pas déchiffrer de façon fiable les discussions chiffrées. Il suffit pour les autres. Avec OIDC (recommandé) ou un mot de passe, Antre crée et conserve ses propres clés d’appareil Matrix.",
		encryptionVerify:
			"Une fois le canal connecté, terminez la vérification depuis Element : envoyez <code>verify yes</code>, <code>verify no</code>, <code>verify show</code> ou <code>verify cancel</code> comme un message normal dans la même discussion ou le même salon Matrix.",
		authOidc: "OIDC (recommandé)",
		signedInOidc: "Connecté avec OIDC",
		waitingOidc: "En attente de la connexion OIDC…",
		oidcTimedOut: "La connexion OIDC a pris trop de temps. Réessayez.",
		authOidcBtn: "Se connecter avec OIDC",
	},
	whatsapp: {
		qrAlt: "QR code pour appairer WhatsApp",
		waitingQr: "En attente du QR code…",
		scanHint: "Dans WhatsApp, ouvrez Réglages › Appareils connectés › Connecter un appareil, puis scannez ce QR code.",
		onlyNew: "Seuls les nouveaux messages seront traités. Les anciennes conversations ne sont pas synchronisées.",
		linkTitle: "Appairez votre WhatsApp",
		step1: "Cliquez sur « Démarrer l’appairage » pour afficher un QR code",
		step2: "Sur votre téléphone, ouvrez WhatsApp › Réglages › Appareils connectés › Connecter un appareil",
		step3: "Scannez le QR code",
		accountIdOptional: "ID du compte (facultatif)",
		allowlistOptional: "Personnes autorisées (facultatif)",
		allowlistPlaceholder: "numéro de téléphone ou ID",
		allowlistHint:
			"Un numéro par ligne. Utile seulement si les messages privés sont réservés aux personnes autorisées.",
		starting: "Démarrage…",
		startPairing: "Démarrer l’appairage",
		pairingFailed: "L’appairage a échoué",
		startAgain: "Recommencer",
		startAgainHint: "WhatsApp a refusé le code. S’il en envoie un autre, il s’affichera ici. Sinon, recommencez.",
		qrRefresh: "Le QR code se renouvelle automatiquement. Gardez cette fenêtre ouverte.",
		modalStep1: "Choisissez un ID de compte ci-dessous : le nom que vous voulez",
	},
	slack: {
		botTokenRequired: "Saisissez le jeton du bot.",
		appTokenRequired: "Saisissez le jeton d’application, dont le mode Socket a besoin.",
		signingSecretRequired: "Saisissez le secret de signature, dont l’Events API a besoin.",
		guideTitle: "Comment configurer un bot Slack",
		guide1: "Allez sur <link>api.slack.com/apps</link> et créez une application",
		guide2:
			"Dans OAuth & Permissions, ajoutez les scopes du bot : <code>app_mentions:read</code>, <code>chat:write</code>, <code>files:write</code>, <code>im:history</code> et <code>reactions:write</code>",
		guide3:
			"Abonnez-vous aux événements du bot : <code>app_mention</code> et <code>message.im</code>. Pour piloter le bot par des réactions, ajoutez aussi le scope <code>reactions:read</code> et l’événement <code>reaction_added</code>",
		guide4:
			"Pour <code>mention_mode = always</code> dans les canaux publics, ajoutez <code>channels:history</code> et <code>message.channels</code>. Pour les canaux privés, ajoutez <code>groups:history</code> et <code>message.groups</code>. Pour les messages privés à plusieurs, ajoutez <code>mpim:history</code> et <code>message.mpim</code>. Chaque scope donne l’accès, et l’événement associé transmet les messages",
		guide5: "Installez l’application dans votre espace de travail et copiez le Bot User OAuth Token",
		guide6:
			"Pour le mode Socket : activez-le et générez un App-Level Token avec le scope <code>connections:write</code>",
		guide7:
			"Pour l’Events API, renseignez ces Request URLs (remplacez <code><id></code> par l’ID du compte ci-dessous) : Event Subscriptions <code>https://your-host/api/channels/slack/<id>/events</code>, Interactivity <code>https://your-host/api/channels/slack/<id>/interactions</code>, Slash Commands <code>https://your-host/api/channels/slack/<id>/commands</code>",
		guideEvents:
			"Pour Events API à la place : choisissez-le comme mode de connexion ci-dessous, puis collez les trois adresses affichées dans <strong>Event Subscriptions</strong>, <strong>Interactivity</strong> et <strong>Slash Commands</strong>",
		accountIdPlaceholder: "ex. mon-bot-slack",
		botToken: "Jeton du bot (xoxb-…)",
		connectionMode: "Mode de connexion",
		socketMode: "Mode Socket (recommandé)",
		eventsApi: "Events API (webhook HTTP)",
		appToken: "Jeton d’application (xapp-…)",
		signingSecret: "Secret de signature",
		signingSecretPlaceholder: "Secret de signature de Basic Information",
		signingSecretWhere: "Dans votre application Slack, sous Basic Information › App Credentials.",
		apiBaseUrl: "URL de base de l’API Slack",
		apiBaseUrlHint:
			"Laissez vide pour Slack. Utile seulement pour un proxy compatible Slack ou une passerelle de test.",
		streaming: "Affichage en direct des réponses",
		streamEdit: "Un message mis à jour (par défaut)",
		streamNative: "Texte en direct et cartes d’outils",
		streamOff: "Désactivé (envoi à la fin)",
		streamHint:
			"Le texte en direct de Slack exige des réponses dans un fil, et affiche le nom des outils sans leurs arguments ni leurs résultats.",
		allowedUsers: "Utilisateurs Slack autorisés (ID)",
		allowedUsersHint: "Un par ligne. Ces personnes pourront écrire à votre bot.",
		connect: "Connecter Slack",
		nativeStreamingHint:
			"Le texte en direct de Slack exige des réponses dans un fil, et une API qui prend en charge cet affichage.",
		groupPolicy: "Canaux Slack",
		groupAllowlistOnly: "Canaux Slack autorisés uniquement",
		groupOpen: "Tous les canaux Slack",
		mentionMode: "Réponses dans les canaux Slack",
		channelAllowlist: "Canaux autorisés (ID de canaux Slack)",
		requestUrls: "Adresses à donner à Slack (Request URLs)",
		requestUrlsHint: "Collez chaque adresse dans la page du même nom de votre application Slack.",
		requestUrlsWait: "Saisissez d’abord l’ID du compte : les adresses le contiennent.",
	},
	teams: {
		appIdFirst: "Saisissez d’abord l’App ID.",
		invalidBaseUrl: "Saisissez une URL publique valide, ex. https://bot.example.com.",
		publicUrlRequired: "Teams a besoin d’une URL publique",
		publicUrlHint:
			"Teams envoie ses messages à Antre, qui doit être joignable en HTTPS. Configurez un tunnel à l’étape <strong>Accès à distance</strong>, avant celle-ci, ou saisissez une URL publique ci-dessous.",
		guideTitle: "Comment créer un bot Teams",
		optionA: "Option A : portail des développeurs Teams (le plus simple)",
		a1: "Ouvrez le <link>portail des développeurs Teams › Bot Management</link>",
		a2: "Cliquez sur <strong>New Bot</strong>, donnez-lui un nom et cliquez sur <strong>Add</strong>",
		a3: "Allez dans <strong>Configure</strong> et copiez le <strong>Bot ID</strong> : c’est votre App ID",
		a4: "Dans <strong>Client secrets</strong>, cliquez sur <strong>Add a client secret</strong> et copiez la valeur",
		optionB: "Option B : portail Azure",
		b1: "Ouvrez le <link>portail Azure › Create Azure Bot</link>",
		b2: "Créez le bot, puis allez dans <strong>Configuration</strong> pour trouver l’App ID",
		b3: "Cliquez sur <strong>Manage Password</strong>, puis sur <strong>New client secret</strong>, pour obtenir l’App Password",
		afterCreate:
			"Une fois le bot créé, générez le point de terminaison ci-dessous et collez-le comme <strong>Messaging endpoint</strong> dans les réglages du bot.",
		appId: "App ID (Bot ID d’Azure)",
		appIdPlaceholder: "ex. 12345678-abcd-efgh-ijkl-000000000000",
		appPassword: "App Password (secret client d’Azure)",
		clientSecretPlaceholder: "Valeur du secret client",
		webhookSecret: "Secret du webhook",
		webhookSecretHint: "(facultatif)",
		autoGenerate: "Laissez vide pour en générer un.",
		publicBaseUrl: "URL publique de base",
		publicBaseUrlHint: "(l’adresse HTTPS d’Antre)",
		localAddress: "Cette adresse semble locale. Teams a besoin d’une URL HTTPS joignable depuis Internet.",
		generateEndpoint: "Générer le point de terminaison",
		endpointLabel: "Point de terminaison de messagerie",
		endpointPaste: "Collez-le dans les réglages de votre bot.",
		appPasswordRequired: "Saisissez l’App Password.",
		webhookHttps: "Teams envoie ses messages à Antre, qui doit être joignable en HTTPS.",
		tailscaleConnected:
			"Tailscale est connecté. Activez <strong>Funnel</strong> pour rendre Antre joignable depuis Internet.",
		enableFunnel: "Activer Tailscale Funnel",
		enableFunnelOr:
			"Activez <strong>Tailscale Funnel</strong> dans Paramètres › Accès à distance, ou utilisez <ngrok>ngrok</ngrok> ou <cf>Cloudflare Tunnel</cf>.",
		funnelActive: "Tailscale Funnel est activé. Adresse publique :",
		modalA2: "Cliquez sur <strong>New Bot</strong>, donnez-lui un nom et copiez le <strong>Bot ID</strong> (App ID)",
		modalA3: "Dans <strong>Client secrets</strong>, ajoutez un secret et copiez sa valeur (App Password)",
		modalB1: "<link>Créez un Azure Bot</link>, puis trouvez l’App ID dans Configuration",
		thenGenerate:
			"Générez ensuite le point de terminaison ci-dessous et collez-le comme <strong>Messaging endpoint</strong> dans les réglages du bot.",
		fullGuide: "Guide complet",
		httpsLocal:
			"L’adresse HTTPS d’Antre. Si Antre n’est pas joignable depuis Internet, utilisez <ngrok>ngrok</ngrok> ou <cf>Cloudflare Tunnel</cf>.",
	},
	telegram: {
		step1: "Ouvrez <link>@BotFather</link> dans Telegram",
		chatWithBot: "Écrivez à votre bot : <link>t.me/{{username}}</link>",
	},
	discord: {
		guideTitle: "Comment configurer un bot Discord",
		step1: "Allez sur le <link>Discord Developer Portal</link>",
		step2: "Créez une Application, ouvrez son onglet Bot et copiez le jeton du bot",
		step3: "Activez <strong>Message Content Intent</strong> dans Privileged Gateway Intents",
		step4: "Collez le jeton ci-dessous : un lien d’invitation apparaît alors",
		step5: "Vous pouvez aussi écrire directement au bot sans l’ajouter à un serveur",
		accountIdPlaceholder: "ex. mon_bot_discord",
		botToken: "Jeton du bot",
		botTokenPlaceholder: "Jeton du bot fourni par le Developer Portal",
		inviteTitle: "Inviter le bot sur un serveur",
		inviteHint: "Ouvrez ce lien pour ajouter le bot (Send Messages, Attach Files, Read Message History) :",
		allowedUsers: "Noms d’utilisateur Discord autorisés",
		allowedUsersHint: "Un nom d’utilisateur par ligne. Ces personnes pourront écrire à votre bot.",
		channelPatterns: "Motifs de noms de salon (facultatif)",
		channelPatternsHint:
			"Un motif par ligne, ex. ticket-* ou support-*, où * remplace n’importe quel texte. Le bot ne répond alors que dans les salons de serveur dont le nom correspond, sans devoir être mentionné.",
		accountIdPlaceholder2: "ex. mon-bot-discord",
		tokenPlaceholder: "Jeton du bot Discord",
		patternHint:
			"Avec un motif, où * remplace n’importe quel texte, le bot ne répond que dans les salons de serveur dont le nom correspond, sans devoir être mentionné.",
		categoryIds: "ID de catégories (facultatif)",
		categoryHint:
			"Le bot ne répond que dans les salons de ces catégories Discord. S’il y a aussi des motifs de noms, l’un des deux suffit.",
	},
	nostr: {
		secretKeyRequired: "Saisissez la clé secrète.",
		guideTitle: "Comment configurer les messages privés sur Nostr",
		step1: "Générez une clé secrète Nostr, ou utilisez-en une que vous avez déjà (nsec1… ou hexadécimal)",
		step2: "Saisissez les URL des relais, ou gardez celles par défaut",
		step3: "Ajoutez les clés publiques autorisées (npub1… ou hexadécimal)",
		step4: "Envoyez un message privé à la clé publique du bot depuis n’importe quelle application Nostr",
		accountIdPlaceholder: "ex. mon-bot-nostr",
		secretKey: "Clé secrète",
		secretKeyPlaceholder: "nsec1… ou 64 caractères hexadécimaux",
		secretKeyHint: "Commence par nsec1, ou compte 64 caractères hexadécimaux.",
		relays: "Relais (séparés par des virgules)",
		allowedKeys: "Clés publiques autorisées (une par ligne, npub1 ou hexadécimal)",
		connect: "Connecter Nostr",
		allowedKeysShort: "Clés publiques autorisées",
		groups: "Groupes Buzz / NIP-29 (séparés par des virgules, facultatif)",
		groupsHint:
			"ID de groupes NIP-29 à rejoindre sur un relais de type Buzz. Laissez vide pour les messages privés uniquement.",
		messageKind: "Type des messages de groupe",
		kindStandard: "NIP-29 standard (kind 9)",
		kindBuzz: "Buzz (kind 40002)",
		kindHint:
			"Les deux types sont toujours lus, et une réponse reprend celui du message auquel elle répond. Ce réglage ne concerne que les messages que le bot envoie en premier.",
		ackReactions: "Accuser réception des messages de groupe par une réaction",
	},
	signal: {
		accountRequired: "Saisissez le compte Signal (numéro de téléphone).",
		daemonRequired: "Saisissez l’URL du démon signal-cli.",
		requires: "A besoin de signal-cli",
		intro:
			"Signal a besoin d’un démon <link>signal-cli</link> en marche, avec JSON-RPC sur HTTP activé. Installez-le, enregistrez ou associez votre compte Signal, puis lancez le démon :",
		account: "Compte Signal (numéro de téléphone)",
		accountPlaceholder: "ex. +33612345678",
		daemonCommand: "Commande du démon",
		daemonUrl: "URL du démon signal-cli",
		groupPolicy: "Groupes",
		groupAllowlistOnly: "Groupes autorisés uniquement",
		groupOpen: "Tous les groupes",
		groupAllowlist: "Groupes autorisés",
		groupIdPlaceholder: "ID de groupe Signal, en base64",
		connect: "Connecter Signal",
	},
	page: {
		modeSendOnly: "Envoi seul, sans réception",
		modePolling: "Vérification régulière des messages",
		modeGateway: "Connexion permanente",
		modeSocket: "Connexion permanente (mode Socket)",
		modeWebhook: "Webhook : demande une adresse publique",
		hintWebhook:
			"A besoin d’une URL joignable depuis Internet. Configurez le service pour qu’il envoie ses événements au point de terminaison ci-dessous.",
		hintPolling: "Antre vérifie régulièrement s’il y a de nouveaux messages. Aucune URL publique n’est nécessaire.",
		hintGateway: "Antre garde une connexion permanente. Aucune URL publique n’est nécessaire.",
		hintSocket: "Antre garde une connexion permanente avec le mode Socket. Aucune URL publique n’est nécessaire.",
		hintSendOnly: "Ce canal ne fait qu’envoyer des messages. Il ne peut pas en recevoir.",
		connectTeams: "Connecter Microsoft Teams",
		connectDiscord: "Connecter Discord",
		connectWhatsApp: "Connecter WhatsApp",
		noChannels: "Aucun canal pour l’instant",
		noChannelsHint: "Choisissez le service sur lequel votre agent répondra.",
		connectFirst: "Connecter un canal",
		offline: "Connexion à Antre perdue. Attendez qu’elle revienne.",
		loadFailed: "Impossible de charger les canaux",
		storageTitle: "Où les canaux sont enregistrés",
		storageText:
			"Les canaux ajoutés ou modifiés ici sont enregistrés dans la base de données d’Antre, et non dans antre.toml :",
		copyStoragePath: "Copier le chemin",
		storageOffered:
			"Les services proposés ici viennent de <code>[channels].offered</code> dans <code>antre.toml</code> : rechargez cette page après avoir modifié cette liste.",
		whatsappConnected: "WhatsApp est connecté",
		noActiveSession: "Aucune session active",
		editTitle: "Modifier {{name}}",
		removeTitle: "Supprimer {{name}}",
		channelWord: "le canal",
	},
	approve: {
		title: "Approuver {{name}}",
		chatOnly: "Peut discuter avec le bot. Aucun accès à cette machine.",
		roleLabel: "Rôle",
		fullAccess:
			"Peut exécuter /sh et d’autres commandes sur cette machine, et lire les sessions et la mémoire d’Antre. C’est comme lui donner votre terminal : réservez ce rôle à vous-même, ou à une personne en qui vous avez toute confiance.",
	},
	validation: {
		usernameRequired: "Saisissez le nom d’utilisateur du bot.",
		appIdRequired: "Saisissez l’App ID.",
		appIdFirst: "Saisissez d’abord l’App ID ou l’ID du compte.",
	},
};
