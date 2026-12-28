/**
 * Cadastra produtos, grupos e saldos de uma loja nova a partir de dois
 * relatórios do sistema antigo.
 *
 *   node scripts/importar-produtos.mjs <fat153.json> <stq041.csv> <LOJA>          # ensaio
 *   node scripts/importar-produtos.mjs <fat153.json> <stq041.csv> <LOJA> --gravar # grava
 *   … --gravar --so-ncm   # só preenche o NCM de quem está sem; não toca em saldo
 *
 * - **Quem entra:** com saldo positivo, ou vendido no ano mais recente do
 *   arquivo. O resto é cadastro parado e só encheria a busca do caixa.
 * - **O código é o personalizado** (P3029), que é o que o caixa digita. O número
 *   interno só serve para casar os dois arquivos.
 * - **A unidade é provisória ("UN"):** nenhum dos dois relatórios a traz.
 * - **Sem preço entra desativado:** ativo, o caixa o venderia por zero.
 * - **Fracionado** quando o saldo é quebrado, ou quando mais de um quarto do grupo é:
 *   saco vendido por milheiro sai em 0,5, mesmo que hoje o saldo seja inteiro.
 * - **O saldo é AJUSTE** até o número do arquivo, então rodar de novo não dobra.
 *   Produto que já existe não tem cadastro nem preço alterados.
 */
import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"

const [arqProdutos, arqEstoque, loja, ...opcoes] = process.argv.slice(2)
if (!loja || !process.env.DATABASE_URL) {
  // Sem cair no .env de propósito: ele aponta para o banco de outra empresa.
  console.error("uso: DATABASE_URL=... node scripts/importar-produtos.mjs <fat153.json> <stq041.csv> <LOJA> [--gravar]")
  process.exit(1)
}
const gravar = opcoes.includes("--gravar")
const soNcm = opcoes.includes("--so-ncm")
const UNIDADE = "UN"

const ler = (f) => readFileSync(f, "utf8").replace(/^\uFEFF/, "")
const numero = (s) => Number((s ?? "").trim().replace(/\./g, "").replace(",", ".")) || 0
const arredondar = (v, casas) => Math.round(v * 10 ** casas) / 10 ** casas
const limpo = (s) => (s ?? "").replace(/\s+/g, " ").trim()

const [cab, ...linhas] = ler(arqEstoque)
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => l.slice(1, -1).split('";"'))
const col = (nome) => {
  const i = cab.indexOf(nome)
  if (i < 0) throw new Error(`coluna "${nome}" não encontrada: ${cab.join(" | ")}`)
  return i
}
const C = { cod: col("Cód. Produto"), qtd: col("Quantidade"), custo: col("Vr. Custo"), venda: col("Vr. Venda") }
/** O stq041 só traz o NCM quando a coluna foi marcada na exportação. */
const colNcm = cab.indexOf("Ncm")
if (soNcm && colNcm < 0) throw new Error("o arquivo de estoque não tem a coluna Ncm")
const estoque = new Map(linhas.map((l) => [l[C.cod].trim().replace(/^0+/, ""), l]))

const lista = JSON.parse(ler(arqProdutos))
const ano = lista.map((p) => p.dt_ultima_venda ?? "").sort().at(-1).slice(0, 4)

const produtos = []
for (const p of lista) {
  const e = estoque.get(p.id_produto_int.trim())
  if (!e) continue
  const saldo = arredondar(numero(e[C.qtd]), 3)
  if (!(saldo > 0) && !(p.dt_ultima_venda ?? "").startsWith(ano)) continue
  const [, grupo, nomeDoGrupo] = limpo(p.id_grupo).match(/^(\d+) - (.+)$/)
  produtos.push({
    codigo: limpo(p.tx_codigo_personalizado).toUpperCase(),
    descricao: limpo(p.descricao),
    preco: arredondar(numero(e[C.venda]), 2),
    custo: arredondar(numero(e[C.custo]), 4),
    grupo,
    nomeDoGrupo,
    saldo,
    ncm: colNcm >= 0 && /^\d{8}$/.test(e[colNcm].trim()) ? e[colNcm].trim() : null,
  })
}

const repetidos = produtos.filter((p, i) => !p.codigo || produtos.findIndex((q) => q.codigo === p.codigo) !== i)
if (repetidos.length) {
  console.error("código vazio ou repetido, nada feito:", repetidos.map((p) => `${p.codigo} ${p.descricao}`).join("; "))
  process.exit(1)
}

const quebrado = (p) => !Number.isInteger(p.saldo)
const grupos = new Map(produtos.map((p) => [p.grupo, p.nomeDoGrupo]))
const gruposFracionados = new Set(
  [...grupos.keys()].filter((g) => {
    const deles = produtos.filter((p) => p.grupo === g)
    const quebrados = deles.filter(quebrado).length
    // Um só saldo quebrado é engano de lançamento, não o jeito do grupo.
    return quebrados > 1 && quebrados / deles.length > 0.25
  })
)
for (const p of produtos) p.fracionado = quebrado(p) || gruposFracionados.has(p.grupo)

const db = new PrismaClient()
if (!(await db.loja.findUnique({ where: { codigo: loja } }))) {
  console.error(`a loja ${loja} não existe neste banco`)
  await db.$disconnect()
  process.exit(1)
}
const existentes = new Map((await db.produto.findMany()).map((p) => [p.codigo, p]))

const semPreco = produtos.filter((p) => !(p.preco > 0))
console.log(`produtos ................ ${produtos.length} (venda em ${ano} ou saldo)`)
console.log(`já cadastrados .......... ${produtos.filter((p) => existentes.has(p.codigo)).length}`)
console.log(`grupos .................. ${grupos.size}`)
console.log(`vendem fracionado ....... ${produtos.filter((p) => p.fracionado).length}`)
console.log(`grupos fracionados ...... ${[...gruposFracionados].map((g) => grupos.get(g)).join(", ")}`)
console.log(`sem preço (desativados) . ${semPreco.map((p) => p.codigo).join(", ")}`)
console.log(`com NCM ................. ${produtos.filter((p) => p.ncm).length}`)
console.log(`sem custo ............... ${produtos.filter((p) => !p.custo).length}`)

if (gravar && soNcm) {
  let preenchidos = 0
  for (const p of produtos) {
    const e = existentes.get(p.codigo)
    if (!e || e.ncm || !p.ncm) continue
    await db.produto.update({ where: { id: e.id }, data: { ncm: p.ncm } })
    preenchidos++
  }
  console.log(`\nGRAVADO: NCM de ${preenchidos} produtos`)
} else if (gravar) {
  const idDoGrupo = new Map()
  for (const [codigo, nome] of grupos) {
    const g = await db.grupoDeProduto.upsert({ where: { codigo }, update: {}, create: { codigo, nome } })
    idDoGrupo.set(codigo, g.id)
  }
  const agora = new Date()
  // O createMany recusa lista vazia no MongoDB, que é o caso de rodar de novo.
  const novos = produtos.filter((p) => !existentes.has(p.codigo))
  if (novos.length) await db.produto.createMany({
    data: novos.map((p) => ({
        codigo: p.codigo,
        descricao: p.descricao,
        unidade: UNIDADE,
        preco: p.preco,
        ativo: p.preco > 0,
        vendeFracionado: p.fracionado,
        grupoId: idDoGrupo.get(p.grupo),
        ncm: p.ncm,
        ...(p.custo > 0 ? { custo: p.custo, custoEm: agora } : {}),
      })),
  })
  const ids = new Map((await db.produto.findMany()).map((p) => [p.codigo, p.id]))
  const saldos = new Map(
    (await db.movimentoEstoque.groupBy({ by: ["produtoId"], where: { loja }, _sum: { quantidade: true } })).map((s) => [
      s.produtoId,
      s._sum.quantidade ?? 0,
    ])
  )
  const movimentos = produtos
    .map((p) => ({ p, falta: arredondar(p.saldo - (saldos.get(ids.get(p.codigo)) ?? 0), 3) }))
    .filter((m) => m.falta !== 0)
  if (movimentos.length) await db.movimentoEstoque.createMany({
    data: movimentos.map(({ p, falta }) => ({
      produtoId: ids.get(p.codigo),
      loja,
      tipo: "ajuste",
      quantidade: falta,
      operador: "Importação do sistema antigo",
      observacao: `Saldo do sistema antigo: ${p.saldo}`,
    })),
  })
  console.log(`\nGRAVADO: ${ids.size} produtos no catálogo, ${movimentos.length} ajustes de saldo`)
} else {
  console.log("\nENSAIO: nada gravado. Use --gravar para aplicar.")
}
await db.$disconnect()
