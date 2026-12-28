/**
 * Troca a unidade provisória ("UN") dos produtos pela do sistema antigo.
 *
 *   node scripts/importar-unidades.mjs <fat153.json> <stq042.csv>            # ensaio
 *   node scripts/importar-unidades.mjs <fat153.json> <stq042.csv> --gravar
 *
 * - O fat153 liga o número interno (o do stq042) ao código do caixa.
 * - Grafias da mesma unidade viram uma só (MILHEI → MIL, UNID → UN, CAIXA → CX).
 * - Produto com duas unidades fica com a primeira linha, a que casa com o preço.
 * - Milheiro, kg e metro vendem fracionado; os demais, só se o saldo é quebrado.
 * - Só mexe em quem ainda está com "UN": unidade corrigida à mão não é desfeita.
 */
import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"

const [arqProdutos, arqUnidades, ...opcoes] = process.argv.slice(2)
if (!arqUnidades || !process.env.DATABASE_URL) {
  console.error("uso: DATABASE_URL=... node scripts/importar-unidades.mjs <fat153.json> <stq042.csv> [--gravar]")
  process.exit(1)
}
const gravar = opcoes.includes("--gravar")
const ler = (f) => readFileSync(f, "utf8").replace(/^\uFEFF/, "")

const IGUAIS = { MILHEI: "MIL", MILHEIRO: "MIL", UNID: "UN", UND: "UN", CAIXA: "CX", METRO: "MT" }
const FRACIONADAS = new Set(["MIL", "KG", "MT"])

const [cab, ...linhas] = ler(arqUnidades)
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => l.replace(/^"|"$/g, "").split(/"?;"?/))
const col = (nome) => {
  const i = cab.indexOf(nome)
  if (i < 0) throw new Error(`coluna "${nome}" não encontrada: ${cab.join(" | ")}`)
  return i
}
const C = { cod: col("Cód. Produto"), qtd: col("Quantidade"), und: col("Und.") }

const doSistema = new Map()
for (const l of linhas) {
  const id = l[C.cod].replace(/\./g, "").trim()
  if (doSistema.has(id)) continue
  const bruta = l[C.und].trim().toUpperCase()
  doSistema.set(id, { unidade: IGUAIS[bruta] ?? bruta, quebrado: !/,0+$/.test(l[C.qtd].trim()) })
}
const porCodigo = new Map(
  // Cadastro duplicado no sistema antigo: vale o que está no relatório de saldo.
  JSON.parse(ler(arqProdutos)).filter((p) => doSistema.has(p.id_produto_int.trim())).map((p) => [
    p.tx_codigo_personalizado.replace(/\s+/g, " ").trim().toUpperCase() + "|" + p.descricao.replace(/\s+/g, " ").trim(),
    doSistema.get(p.id_produto_int.trim()),
  ])
)

const db = new PrismaClient()
const lotes = new Map()
const sem = []
for (const p of await db.produto.findMany()) {
  if (p.unidade !== "UN") continue
  const u = porCodigo.get(`${p.codigo}|${p.descricao}`)
  if (!u?.unidade) {
    sem.push(p.codigo)
    continue
  }
  const vendeFracionado = FRACIONADAS.has(u.unidade) || u.quebrado
  const chave = `${u.unidade}|${vendeFracionado}`
  if (!lotes.has(chave)) lotes.set(chave, { unidade: u.unidade, vendeFracionado, ids: [] })
  lotes.get(chave).ids.push(p.id)
}
for (const l of lotes.values()) {
  console.log(`${l.unidade.padEnd(4)} ${l.vendeFracionado ? "fracionado" : "inteiro   "} ${l.ids.length}`)
  if (gravar)
    await db.produto.updateMany({
      where: { id: { in: l.ids } },
      data: { unidade: l.unidade, vendeFracionado: l.vendeFracionado },
    })
}
if (sem.length) console.log(`sem unidade no arquivo: ${sem.join(", ")}`)
console.log(gravar ? "GRAVADO" : "ENSAIO: nada gravado. Use --gravar para aplicar.")
await db.$disconnect()
