import crypto from "crypto";
import { loginMachinePay } from "./machinePayService.js";
import { parsearPainelMaquinas } from "./machinePayPainelParser.js";

// Criação de Loja + Caixa (Mercado Pago) pelo painel Machine Pay — mesma tela
// do "☰ Menu → Novo Caixa → Preencher Dados" (popup lojaecaixa.php).
//
// O formulário do popup manda nome_loja, nome_caixa e o access_token do
// Mercado Pago do cliente escolhido (cada <option> do select de clientes
// carrega o token). Esses tokens NUNCA saem do backend: o navegador só vê o
// nome do cliente e um id derivado (hash) do token.

const DEFAULT_LOGIN_URL = "https://www.cyberpix.com.br/pix-adesivo-clientes/";
const CACHE_CLIENTES_MS = 5 * 60 * 1000;

const urlPopup = () =>
  new URL(
    "lojaecaixa.php",
    process.env.MACHINE_PAY_LOGIN_URL || DEFAULT_LOGIN_URL,
  ).toString();

const decodificarHtml = (texto) =>
  String(texto || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/gi, " ");

const textoLimpo = (html) =>
  decodificarHtml(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

// Nunca deixa token do Mercado Pago escapar em mensagem de erro/log.
const semTokens = (texto) =>
  String(texto || "").replace(/APP_USR-[A-Za-z0-9-]+/g, "APP_USR-***");

const idDoToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex").slice(0, 20);

let cacheClientes = null;

const requisitarPopup = async ({ cookies, loginUrl }, corpo) => {
  const resposta = await fetch(urlPopup(), {
    method: corpo ? "POST" : "GET",
    headers: {
      Cookie: cookies,
      Referer: corpo ? urlPopup() : loginUrl,
      ...(corpo ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: corpo ? new URLSearchParams(corpo).toString() : undefined,
  });
  const html = await resposta.text();
  if (!resposta.ok) {
    throw new Error(`Machine Pay respondeu com status ${resposta.status}`);
  }
  return html;
};

// Atributo de uma tag (aspas duplas, simples ou sem aspas).
const atributo = (tag, nome) =>
  tag.match(new RegExp(`\\s${nome}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
    ?.slice(1)
    .find((v) => v !== undefined);

// Token do Mercado Pago na <option>: no value ou em algum data-*.
const tokenDaOpcao = (abertura) => {
  const candidatos = [
    atributo(abertura, "value"),
    ...[...abertura.matchAll(/\sdata-[\w-]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
      (m) => m[1] ?? m[2],
    ),
  ].map((v) => decodificarHtml(v || "").trim());
  return (
    candidatos.find((v) => /^(APP_USR|TEST)-/i.test(v)) ||
    candidatos.find((v) => v.length >= 30 && !/\s/.test(v)) ||
    ""
  );
};

const opcoesDoSelect = (select) =>
  [...select.matchAll(/(<option\b[^>]*>)([\s\S]*?)(?=<option\b|<\/select>|$)/gi)]
    .map(([, abertura, rotulo]) => ({
      token: tokenDaOpcao(abertura),
      nome: textoLimpo(rotulo.replace(/<\/option>[\s\S]*$/i, "")),
    }))
    .filter((cliente) => cliente.token && cliente.nome);

const pareceLogin = (html) =>
  /acao=login|name=["']?snh|type=["']?password/i.test(html) &&
  !/<select/i.test(html);

// A Machine Pay já mudou essa tela: procura primeiro o select conhecido
// (id="cliente_criar"), depois qualquer select de "cliente", e por fim
// qualquer select cujas opções carreguem token do Mercado Pago.
const extrairClientes = (html) => {
  const selects = [...html.matchAll(/<select\b[^>]*>[\s\S]*?<\/select>/gi)].map((m) => m[0]);
  const idOuNome = (s) => {
    const abertura = s.match(/<select\b[^>]*>/i)[0];
    return `${atributo(abertura, "id") || ""} ${atributo(abertura, "name") || ""}`.trim();
  };
  const ordenados = [
    ...selects.filter((s) => /cliente_criar/i.test(idOuNome(s))),
    ...selects.filter((s) => /client/i.test(idOuNome(s)) && !/cliente_criar/i.test(idOuNome(s))),
    ...selects.filter((s) => !/client/i.test(idOuNome(s))),
  ];
  for (const select of ordenados) {
    const opcoes = opcoesDoSelect(select);
    if (opcoes.length) {
      return opcoes.map((cliente) => ({ ...cliente, id: idDoToken(cliente.token) }));
    }
  }

  // Não achou: explica o que veio (sem tokens) para o próximo ajuste.
  let motivo;
  if (pareceLogin(html)) {
    motivo = "a Machine Pay devolveu a tela de login (a sessão não foi aceita no Novo Caixa)";
  } else if (selects.length) {
    motivo = `a tela tem ${selects.length} lista(s) (${selects
      .map((s) => idOuNome(s) || "sem id")
      .join(", ")}), mas nenhuma com os clientes`;
  } else {
    const titulo = textoLimpo(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    motivo = `a tela veio sem nenhuma lista${titulo ? ` (título: "${titulo}")` : ""}; os clientes podem estar sendo carregados depois, por script`;
  }
  console.error(
    "[MachinePay Caixas] Lista de clientes não encontrada:",
    semTokens(motivo),
    `| ${html.length} caracteres`,
  );
  throw new Error(
    `Não encontrei a lista de clientes na tela de Novo Caixa da Machine Pay: ${semTokens(motivo)}.`,
  );
};

const carregarClientes = async ({ forcar = false } = {}) => {
  if (!forcar && cacheClientes && cacheClientes.expiraEm > Date.now()) {
    return cacheClientes.lista;
  }
  const sessao = await loginMachinePay();
  const lista = extrairClientes(await requisitarPopup(sessao));
  cacheClientes = { lista, expiraEm: Date.now() + CACHE_CLIENTES_MS };
  return lista;
};

const obterCliente = async (clienteId) => {
  let cliente = (await carregarClientes()).find((item) => item.id === clienteId);
  if (!cliente) {
    cliente = (await carregarClientes({ forcar: true })).find(
      (item) => item.id === clienteId,
    );
  }
  if (!cliente) {
    const erro = new Error("Cliente não encontrado na Machine Pay.");
    erro.status = 404;
    throw erro;
  }
  return cliente;
};

export const listarClientesMachinePay = async () =>
  (await carregarClientes({ forcar: true }))
    .map(({ id, nome }) => ({ id, nome }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));

// "Buscar Caixas" do popup: lista os caixas que o cliente já tem.
export const listarCaixasCliente = async (clienteId) => {
  const cliente = await obterCliente(clienteId);
  const sessao = await loginMachinePay();
  const html = await requisitarPopup(sessao, {
    access_token: cliente.token,
    buscar_caixas: "",
  });

  const lista = html.match(/id="caixasModal"[\s\S]*?<\/ul>/i)?.[0] || "";
  const caixas = [...lista.matchAll(/<li>([\s\S]*?)<\/li>/gi)]
    .map(([, item]) => {
      const texto = textoLimpo(item);
      return {
        idCaixa: texto.match(/ID do Caixa:\s*(\d+)/i)?.[1] || "",
        nome: texto.match(/Cliente:\s*(.+)$/i)?.[1]?.trim() || "",
      };
    })
    .filter((caixa) => caixa.idCaixa || caixa.nome);

  return { cliente: cliente.nome, caixas };
};

const valorPorId = (html, id) => {
  const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>([\\s\\S]*?)</`, "i"));
  if (tag) return textoLimpo(tag[1]);
  return "";
};

// "Criar Loja e Caixa": mesmo nome na loja e no caixa.
export const criarLojaECaixa = async ({ clienteId, nome }) => {
  const nomeLimpo = String(nome || "").replace(/\s+/g, " ").trim();
  if (nomeLimpo.length < 2 || nomeLimpo.length > 60) {
    const erro = new Error("O nome do caixa deve ter de 2 a 60 caracteres.");
    erro.status = 400;
    throw erro;
  }

  const cliente = await obterCliente(clienteId);
  const sessao = await loginMachinePay();
  const html = await requisitarPopup(sessao, {
    nome_loja: nomeLimpo,
    nome_caixa: nomeLimpo,
    access_token: cliente.token,
  });

  const idCaixa = valorPorId(html, "idCaixa");
  const idLoja = valorPorId(html, "idLoja");
  const qrCodeUrl =
    html.match(/id="qrcode-url"[^>]*value="([^"]*)"/i)?.[1] ||
    html.match(/value="([^"]*)"[^>]*id="qrcode-url"/i)?.[1] ||
    "";

  if (!/^\d+$/.test(idCaixa)) {
    // Sem o ID do caixa na resposta: mostra o que a Machine Pay disse
    // (alerta/erro), sem tokens.
    const alerta =
      html.match(/alert\(\s*["'`]([^"'`]+)["'`]\s*\)/i)?.[1] ||
      textoLimpo(
        html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<select[\s\S]*?<\/select>/gi, " "),
      )
        .replace(/Criação de Loja e Caixa.*$/i, "")
        .slice(0, 300);
    const erro = new Error(
      `A Machine Pay não confirmou a criação de "${nomeLimpo}"${alerta ? `: ${semTokens(alerta)}` : "."}`,
    );
    erro.status = 502;
    throw erro;
  }

  return {
    cliente: cliente.nome,
    nome: nomeLimpo,
    loja: valorPorId(html, "loja") || nomeLimpo,
    idLoja,
    caixa: valorPorId(html, "caixa") || nomeLimpo,
    idCaixa,
    qrCodeUrl: decodificarHtml(qrCodeUrl),
  };
};

// ---- QR codes dos caixas ----
// Só os caixas que aparecem na tela de Equipamentos do painel (maquinas.php),
// não todos os POS da conta Mercado Pago do cliente (lá ficam default_pos e
// caixas repetidos/abandonados). O QR vem do "☰ → Consultar caixa"
// (acao=consulta_caixa), que mostra o JSON do POS com o qr_code: o texto do
// PIX, que o navegador desenha.

const urlPainel = (caminho) =>
  new URL(caminho, process.env.MACHINE_PAY_LOGIN_URL || DEFAULT_LOGIN_URL).toString();

const requisitarPainel = async ({ cookies, loginUrl }, caminho) => {
  const resposta = await fetch(urlPainel(caminho), {
    headers: { Cookie: cookies, Referer: loginUrl },
  });
  if (!resposta.ok) {
    throw new Error(`Machine Pay respondeu com status ${resposta.status}`);
  }
  return resposta.text();
};

// Select "sel_cliente" da tela de Equipamentos: value = usr do cliente no painel.
export const listarClientesPainel = async () => {
  const html = await requisitarPainel(await loginMachinePay(), "maquinas.php");
  const select = html.match(/<select[^>]*id="sel_cliente"[\s\S]*?<\/select>/i)?.[0];
  if (!select) {
    throw new Error("Não encontrei a lista de clientes na tela de Equipamentos da Machine Pay.");
  }
  return [...select.matchAll(/<option[^>]*value="(\d+)"[^>]*>([\s\S]*?)<\/option>/gi)]
    .map(([, id, nome]) => ({ id, nome: textoLimpo(nome) }))
    .filter((cliente) => cliente.nome)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
};

const caixasDoPainel = async (sessao, usr) => {
  if (!/^\d+$/.test(String(usr || ""))) {
    const erro = new Error("Cliente inválido.");
    erro.status = 400;
    throw erro;
  }
  const html = await requisitarPainel(sessao, `maquinas.php?acao=maquinas&usr=${usr}`);
  return parsearPainelMaquinas(html)
    .filter((maquina) => maquina.posId)
    .map((maquina) => ({ idCaixa: maquina.posId, ponto: maquina.nomePonto || "" }));
};

export const listarCaixasPainel = async (usr) => ({
  caixas: await caixasDoPainel(await loginMachinePay(), usr),
});

const consultarCaixa = async (sessao, idCaixa) => {
  const html = await requisitarPainel(
    sessao,
    `maquinas.php?acao=consulta_caixa&psid=${idCaixa}`,
  );
  const json = html.match(/maquinasExibirJsonRetorno\((\{[\s\S]*?\})\);?\s*<\/script>/)?.[1];
  if (!json) throw new Error("A Machine Pay não devolveu os dados do caixa.");
  const pos = JSON.parse(json);
  if (!pos.qr_code) {
    throw new Error(pos.message ? semTokens(pos.message) : "Caixa sem QR code.");
  }
  return { nome: pos.name || "", qrCode: pos.qr_code };
};

export const buscarQrCodesCaixas = async ({ usr, ids }) => {
  const pedidos = [...new Set((ids || []).map(String))];
  if (pedidos.length === 0 || pedidos.length > 200) {
    const erro = new Error("Escolha de 1 a 200 caixas.");
    erro.status = 400;
    throw erro;
  }

  // Só consulta caixas que estão mesmo na tela desse cliente.
  const sessao = await loginMachinePay();
  const doCliente = new Map(
    (await caixasDoPainel(sessao, usr)).map((caixa) => [caixa.idCaixa, caixa]),
  );
  const lista = pedidos.filter((id) => doCliente.has(id));
  if (lista.length === 0) {
    const erro = new Error("Nenhum dos caixas escolhidos está neste cliente.");
    erro.status = 400;
    throw erro;
  }

  const resultados = new Array(lista.length);
  let proximo = 0;
  const trabalhar = async () => {
    while (proximo < lista.length) {
      const i = proximo++;
      const { idCaixa, ponto } = doCliente.get(lista[i]);
      try {
        resultados[i] = { idCaixa, ponto, ...(await consultarCaixa(sessao, idCaixa)), erro: "" };
      } catch (error) {
        resultados[i] = { idCaixa, ponto, nome: "", qrCode: "", erro: error.message };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, lista.length) }, trabalhar));

  return { caixas: resultados };
};
