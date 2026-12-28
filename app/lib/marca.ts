/**
 * De quem é este PDV: o nome nas telas, no e-mail, no boleto e no Pix.
 *
 * O mesmo código atende mais de uma empresa, cada uma no seu servidor e com o
 * seu banco. O que muda entre elas vem de variáveis lidas no BUILD (prefixo
 * VITE_, o único que chega ao navegador) — trocar exige compilar de novo.
 *
 *   VITE_MARCA_NOME       nome curto, no título das páginas
 *   VITE_MARCA_COMPLETO   nome no boleto, no Pix e no remetente do e-mail
 *   VITE_MARCA_EMAIL      endereço de onde saem as notas
 *   VITE_MARCA_LOGO       caminho em /public; vazio mostra o nome escrito
 *
 * Sem VITE_MARCA_NOME vale a BrasSaco. Com ela, nada da BrasSaco serve de
 * reserva: faltando o e-mail ou o logo, a tela omite, em vez de mostrar o de
 * outra empresa.
 */
type Marca = { nome: string; completo: string; email: string; logo: string }

// `?? {}`: scripts rodados fora do Vite não têm import.meta.env.
const env: Record<string, string | undefined> = import.meta.env ?? {}

const nome = env.VITE_MARCA_NOME?.trim()

export const MARCA: Marca = nome
  ? {
      nome,
      completo: env.VITE_MARCA_COMPLETO?.trim() || nome,
      email: env.VITE_MARCA_EMAIL?.trim() || "",
      logo: env.VITE_MARCA_LOGO?.trim() || "",
    }
  : {
      nome: "BrasSaco",
      completo: "BrasSaco Embalagens",
      email: "brassaco@brassaco.com.br",
      logo: "/logo_bel.svg",
    }

/** O ícone da aba é o da BrasSaco; as outras ficam sem, até terem o seu. */
export const MARCA_PADRAO = !nome
