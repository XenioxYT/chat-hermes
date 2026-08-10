export type LegalKind = "privacy" | "terms"

export interface LegalSection {
  heading: string
  paragraphs: string[]
  list?: string[]
}

export interface LegalDoc {
  title: string
  updated: string
  sections: LegalSection[]
}

export const legalContent: Record<LegalKind, LegalDoc> = {
  privacy: {
    title: "Privacy Policy",
    updated: "Last updated: 10 August 2026",
    sections: [
      {
        heading: "Overview",
        paragraphs: [
          "Hermes Chat is a personal, self-hosted AI chat application operated by Tom Lockwood. This policy explains what data the service handles, why, and what you can do about it.",
          "The service is hosted on private infrastructure and is intended for use by the owner and invited users. We keep data collection to the minimum needed to run the service.",
        ],
      },
      {
        heading: "Information we process",
        paragraphs: [
          "Account details: a username and a password hash are stored when an account is created. Passwords are hashed and are never stored or transmitted in plain text.",
          "Conversations: the messages you send and the responses generated are stored so your chat history is available when you return. This includes uploaded files and any reasoning or metadata attached to messages.",
          "Settings: your preferences (theme, model selection, and other configuration) are stored to persist across sessions.",
          "Connected services: if you choose to connect third-party accounts (for example Google or Microsoft), we store the authorisation tokens you grant so the requested features work. You can disconnect these at any time.",
        ],
      },
      {
        heading: "How your data is used",
        paragraphs: [
          "Conversation content is transmitted to third-party AI model providers solely to generate responses to your messages. We send only the content needed for that purpose.",
          "Connected-service credentials are used only to perform the actions you request (such as reading email or files from an account you connected).",
          "We do not sell, rent, or trade your data, and we do not serve advertising or use third-party trackers.",
        ],
      },
      {
        heading: "Storage and retention",
        paragraphs: [
          "Data is stored on servers operated by the service owner in the United Kingdom. Conversations and settings are retained until you delete them or request deletion.",
          "Deleting a chat removes its stored messages. Deleting your account removes your account details and chat history.",
        ],
      },
      {
        heading: "Sharing and disclosure",
        paragraphs: [
          "We do not share your personal data with third parties except: (a) AI model providers, as described above, solely to generate responses; and (b) connected third-party services you have authorised, so they can perform the actions you request.",
          "We may disclose data if required by law or to protect the security and integrity of the service.",
        ],
      },
      {
        heading: "Security",
        paragraphs: [
          "Access to the service is protected by password authentication, and sessions use signed tokens. Transport is encrypted (HTTPS). No system is completely secure; we apply reasonable measures appropriate for a personal service.",
        ],
      },
      {
        heading: "Your rights",
        paragraphs: [
          "You can request a copy of the data held about you, ask for it to be corrected, or ask for it to be deleted. Contact us at tom@xeniox.uk and we will respond within a reasonable time.",
        ],
      },
      {
        heading: "Contact",
        paragraphs: [
          "Questions about this policy can be sent to tom@xeniox.uk. This policy may be updated from time to time; the date above shows when it was last changed.",
        ],
      },
    ],
  },
  terms: {
    title: "Terms of Service",
    updated: "Last updated: 10 August 2026",
    sections: [
      {
        heading: "Acceptance of terms",
        paragraphs: [
          "By accessing or using Hermes Chat, you agree to these terms. If you do not agree, do not use the service.",
        ],
      },
      {
        heading: "The service",
        paragraphs: [
          "Hermes Chat is a personal AI chat application provided by Tom Lockwood. It lets users have conversations with an AI agent, manage chat history, and optionally connect third-party services.",
          "The service is provided for personal, non-commercial use by the owner and invited users.",
        ],
      },
      {
        heading: "Your account",
        paragraphs: [
          "You are responsible for keeping your credentials secure and for all activity under your account. Notify us at tom@xeniox.uk if you believe your account has been compromised.",
          "We may suspend or delete accounts that are used in breach of these terms.",
        ],
      },
      {
        heading: "Acceptable use",
        paragraphs: [
          "You agree not to misuse the service: do not attempt to disrupt it, probe or bypass its security, or use it for unlawful purposes.",
          "Content you generate through the service is your responsibility. Do not use the service to create or store illegal material.",
        ],
      },
      {
        heading: "AI output",
        paragraphs: [
          "Responses are generated by AI models and may be inaccurate, incomplete, or unsuitable for a given purpose. They are provided for informational purposes only and should not be relied on for professional, legal, medical, or financial decisions.",
        ],
      },
      {
        heading: "Third-party services",
        paragraphs: [
          "Connected services (such as Google or Microsoft) are governed by their own terms and privacy policies. We are not responsible for third-party services you choose to connect.",
        ],
      },
      {
        heading: "No warranty",
        paragraphs: [
          "The service is provided \"as is\" and \"as available\", without warranties of any kind, express or implied. We do not guarantee that it will be uninterrupted, error-free, or that data will never be lost.",
        ],
      },
      {
        heading: "Limitation of liability",
        paragraphs: [
          "To the maximum extent permitted by law, the service owner is not liable for any indirect, incidental, or consequential damages arising from your use of the service.",
        ],
      },
      {
        heading: "Governing law",
        paragraphs: [
          "These terms are governed by the laws of England and Wales.",
        ],
      },
      {
        heading: "Contact",
        paragraphs: [
          "Questions about these terms can be sent to tom@xeniox.uk.",
        ],
      },
    ],
  },
}
