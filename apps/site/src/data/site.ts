export const SITE_URL = "https://compor.mathai.com.br";
export const SITE_NAME = "Compor";

export const HERO_TITLE =
  "O que você salvou pode virar trabalho.";

export const HERO_SUBTITLE =
  "Junte imagens, links, posts e materiais de marca. Escolha o que aproveitar e teste uma direção antes de finalizar a peça.";

export const PAGE_TITLE = "Compor — Referências e prototipação criativa";

export const CTA_LABEL = "Entrar na lista";

export const FINAL_CTA = "Quer experimentar o Compor?";

export const AUDIENCE =
  "Para designers e pessoas criativas que já têm referências e precisam mostrar uma direção antes do acabamento.";

export const STEPS = [
  {
    title: "Junte referências",
    body: "Reúna seus materiais e registre de onde vieram e o que chamou sua atenção.",
  },
  {
    title: "Gere protótipos",
    body: "Selecione o que quer usar e peça um rascunho visual para testar a direção.",
  },
  {
    title: "Refine",
    body: "Revise a arte e a legenda. Ajuste o pedido ou a imagem, preservando a versão anterior.",
  },
] as const;

export const CAPTION_STEP = {
  title: "Copiar a legenda",
  body: "O texto sai separado, para colar onde você publicar.",
} as const;

export const FAQ = [
  {
    question: "Preciso gerar uma imagem para usar minhas referências?",
    answer: "Não. Você pode reunir o material e continuar no seu editor habitual.",
  },
  {
    question: "O protótipo é uma peça final?",
    answer: "Não. Use-o para discutir a direção e confira o conteúdo antes de aprovar.",
  },
  {
    question: "Como o texto sai da geração?",
    answer: "O texto visual faz parte da imagem. A legenda do post é separada.",
  },
] as const;

export const EXAMPLE = {
  stamp: "Exemplo ilustrativo",
  kicker: "Curso",
  course: "Planilhas para a rotina",
  detail: "Cinco aulas gravadas, com exercícios.",
  date: "3 de novembro",
  price: "R$ 470",
  nextDate: "19 de novembro",
  nextPrice: "R$ 390",
  note: "Exemplo ilustrativo. Não é uma oferta real.",
} as const;

export function ctaHref(): string {
  return "/#lista";
}

export const WAITLIST_SUBMIT_TARGET =
  import.meta.env.PUBLIC_WAITLIST_SUBMIT_TARGET || "mailto:we@mathai.com.br";

export function exampleCaption(date: string, price: string): string {
  return [
    `Inscrições abertas para ${EXAMPLE.course}.`,
    EXAMPLE.detail,
    `Encontro em ${date}.`,
    `Investimento: ${price}.`,
  ].join("\n");
}

export function jsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        logo: `${SITE_URL}/favicon.svg`,
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        inLanguage: "pt-BR",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_NAME,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: `${SITE_URL}/`,
        inLanguage: "pt-BR",
        description: HERO_SUBTITLE,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ],
  };
}
