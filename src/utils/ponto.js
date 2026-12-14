// Regras do ponto (perfil GIRAKIDS): sequência das batidas, distância até a
// loja e o resumo de cada dia (trabalhado, almoço, saldo, atraso, avisos).
// Datas no horário de Brasília (o servidor roda em UTC; o Brasil não tem
// mais horário de verão).

const UMA_HORA = 60 * 60 * 1000;

export const TIPOS_PONTO = ["ENTRADA", "SAIDA_ALMOCO", "VOLTA_ALMOCO", "SAIDA"];

// Até 10 min a mais ou a menos no dia não conta como extra nem como débito
// (CLT art. 58 §1º). Também é a tolerância do atraso na entrada.
export const TOLERANCIA_MIN = 10;
// Jornada aberta há mais que isso é dada como esquecida: libera nova entrada
const HORAS_JORNADA_ESQUECIDA = 16;
// Evita batida dupla por clique repetido
export const SEGUNDOS_ENTRE_BATIDAS = 60;
export const DIAS_TRABALHO_PADRAO = [1, 2, 3, 4, 5, 6];

// "2026-12-09" do momento, em Brasília
export const diaEmBrasilia = (data = new Date()) =>
  new Date(new Date(data).getTime() - 3 * UMA_HORA).toISOString().slice(0, 10);

// Dia "2026-12-09" + hora "08:30" em Brasília -> Date
export const momentoEmBrasilia = (dia, hora) => new Date(`${dia}T${hora}:00.000-03:00`);

export const somarDias = (dia, quantidade) => {
  const data = new Date(`${dia}T12:00:00.000Z`);
  data.setUTCDate(data.getUTCDate() + quantidade);
  return data.toISOString().slice(0, 10);
};

// 0 = domingo
export const diaDaSemana = (dia) => new Date(`${dia}T12:00:00.000Z`).getUTCDay();

// "2026-12" -> { inicio: "2026-12-01", fim: "2026-12-31" }
export const limitesDoMes = (mes) => {
  const inicio = `${mes}-01`;
  const fim = somarDias(`${somarDias(inicio, 32).slice(0, 7)}-01`, -1);
  return { inicio, fim };
};

const minutosEntre = (inicio, fim) =>
  Math.max(0, Math.round((new Date(fim).getTime() - new Date(inicio).getTime()) / 60000));

// ---------- Como pagar cada tipo de dia (por funcionário) ----------
// tipo: HORA_EXTRA (com percentual), DIARIA (com valor) ou SALARIO (já está
// no salário: o dia segue a escala normal / a hora a mais não é paga).
// normal = horas além da jornada num dia normal de trabalho.
export const CATEGORIAS_DIA = ["normal", "sabado", "domingo", "feriado", "folga"];
export const TIPOS_PAGAMENTO = ["HORA_EXTRA", "DIARIA", "SALARIO"];
export const REGRAS_PADRAO = {
  normal: { tipo: "HORA_EXTRA", percentual: 50 },
  sabado: { tipo: "SALARIO" },
  domingo: { tipo: "SALARIO" },
  feriado: { tipo: "HORA_EXTRA", percentual: 100 },
  folga: { tipo: "HORA_EXTRA", percentual: 100 },
};

// Uma regra válida (ou null). DIARIA com valor 0 usa o valor padrão da diária.
const normalizarRegra = (categoria, regra) => {
  if (!regra || typeof regra !== "object" || !TIPOS_PAGAMENTO.includes(regra.tipo)) return null;
  if (categoria === "normal" && regra.tipo === "DIARIA") return null;
  if (regra.tipo === "HORA_EXTRA") {
    const percentual = Math.round(Number(regra.percentual));
    return {
      tipo: "HORA_EXTRA",
      percentual: Number.isFinite(percentual) ? Math.min(300, Math.max(0, percentual)) : categoria === "normal" ? 50 : 100,
    };
  }
  if (regra.tipo === "DIARIA") {
    const valor = Number(String(regra.valor ?? 0).replace(",", "."));
    return { tipo: "DIARIA", valor: Number.isFinite(valor) && valor > 0 ? Number(valor.toFixed(2)) : 0 };
  }
  return { tipo: "SALARIO" };
};

// Regras completas: o que vier válido em `regras`, o resto de `base`
export const normalizarRegras = (regras, base = REGRAS_PADRAO) =>
  Object.fromEntries(CATEGORIAS_DIA.map((c) => [c, normalizarRegra(c, regras?.[c]) || base[c]]));

// Só as exceções de um funcionário (categorias sem regra = segue o padrão)
export const normalizarExcecoesRegras = (regras) =>
  Object.fromEntries(
    CATEGORIAS_DIA.map((c) => [c, normalizarRegra(c, regras?.[c])]).filter(([, regra]) => regra),
  );

// Valores em R$ da empresa/exceções: diária e almoço por dia trabalhado.
// O valor da hora não é cadastrado: sai do salário de cada funcionário
// (valorDaHora). `parcial`: campo vazio fica de fora (segue o padrão).
export const CAMPOS_VALORES = ["valorDiaria", "valorAlmoco"];

// Horas do mês (CLT): horas da semana x 5. Ex.: 44h/semana = 220h
export const horasMensais = (jornadaMinutos, diasPorSemana) =>
  Math.round((Number(jornadaMinutos) / 60) * Number(diasPorSemana) * 5);

// Valor da hora = salário / horas do mês (0 sem salário)
export const valorDaHora = (salario, jornadaMinutos, diasPorSemana) => {
  const s = Number(salario);
  const horas = horasMensais(jornadaMinutos, diasPorSemana);
  return s > 0 && horas > 0 ? s / horas : 0;
};
export const normalizarValores = (valores, { parcial = false } = {}) => {
  const resultado = {};
  for (const campo of CAMPOS_VALORES) {
    const bruto = valores?.[campo];
    if (bruto === null || bruto === undefined || bruto === "") {
      if (!parcial) resultado[campo] = 0;
      continue;
    }
    const numero = Number(String(bruto).replace(",", "."));
    if (Number.isFinite(numero) && numero >= 0) resultado[campo] = Number(numero.toFixed(2));
    else if (!parcial) resultado[campo] = 0;
  }
  return resultado;
};

// Pagamento de um funcionário: padrão da empresa (`geral`) + exceções dele
export const configPagamento = (geral, usuario) => ({
  regras: normalizarRegras(usuario?.regrasPonto, normalizarRegras(geral?.regras)),
  valores: { ...normalizarValores(geral?.valores), ...normalizarValores(usuario?.valoresPonto, { parcial: true }) },
});

const reais = (valor) => `R$ ${Number(valor || 0).toFixed(2).replace(".", ",")}`;
const ROTULO_CATEGORIA = { sabado: "Sábado", domingo: "Domingo", feriado: "Feriado", folga: "Folga" };
const descreverRegra = (regra, valores) =>
  regra.tipo === "HORA_EXTRA"
    ? `hora extra ${regra.percentual}%`
    : regra.tipo === "DIARIA"
      ? `diária ${reais(regra.valor || valores?.valorDiaria)}`
      : "já incluso no salário";

// ---------- Feriados ----------
// Domingo de Páscoa (Meeus/Jones/Butcher)
const pascoa = (ano) => {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
};

const FERIADOS_FIXOS = [
  ["01-01", "Confraternização Universal"],
  ["04-21", "Tiradentes"],
  ["05-01", "Dia do Trabalho"],
  ["09-07", "Independência"],
  ["10-12", "Nossa Senhora Aparecida"],
  ["11-02", "Finados"],
  ["11-15", "Proclamação da República"],
  ["11-20", "Consciência Negra"],
  ["12-25", "Natal"],
];

// Feriados nacionais de um ano: [{ data, nome }]
export const feriadosNacionais = (ano) =>
  [
    ...FERIADOS_FIXOS.map(([mesDia, nome]) => ({ data: `${ano}-${mesDia}`, nome })),
    { data: somarDias(pascoa(ano), -2), nome: "Sexta-feira Santa" },
  ].sort((a, b) => a.data.localeCompare(b.data));

// Map dia -> nome dos feriados entre `inicio` e `fim`: nacionais + os
// cadastrados (`locais`: [{ data, nome }])
export const feriadosEntre = (inicio, fim, locais = []) => {
  const mapa = new Map();
  for (let ano = Number(inicio.slice(0, 4)); ano <= Number(fim.slice(0, 4)); ano += 1) {
    for (const f of feriadosNacionais(ano)) mapa.set(f.data, f.nome);
  }
  for (const f of locais) mapa.set(f.data, f.nome || "Feriado");
  for (const dia of [...mapa.keys()]) if (dia < inicio || dia > fim) mapa.delete(dia);
  return mapa;
};

// Jornada do cadastro do funcionário
// `geral`: configuração de pagamento da empresa (aba Pagamento do ponto)
export const configPonto = (usuario, geral = {}) => {
  const dias = Array.isArray(usuario?.diasTrabalho)
    ? usuario.diasTrabalho.map(Number).filter((d) => d >= 0 && d <= 6)
    : DIAS_TRABALHO_PADRAO;
  const jornadaMinutos = Number(usuario?.jornadaDiariaMinutos ?? 480);
  const pagamento = configPagamento(geral, usuario);
  const salario = Number(usuario?.salario) || 0;
  // Hora extra é calculada em cima do salário
  pagamento.valores = {
    ...pagamento.valores,
    salario,
    horasMes: horasMensais(jornadaMinutos, dias.length),
    valorHora: valorDaHora(salario, jornadaMinutos, dias.length),
  };
  return {
    jornadaMinutos,
    almocoMinutos: Number(usuario?.almocoMinutos ?? 60),
    diasTrabalho: dias,
    horarioEntrada: /^\d{2}:\d{2}$/.test(usuario?.horarioEntrada || "") ? usuario.horarioEntrada : null,
    // Dias antes de começar a bater ponto não contam como falta
    desde: usuario?.pontoDesde || (usuario?.createdAt ? diaEmBrasilia(usuario.createdAt) : null),
    ...pagamento,
  };
};

export const ehDiaDeTrabalho = (config, dia) => config.diasTrabalho.includes(diaDaSemana(dia));

// Distância em metros entre dois pontos (Haversine)
export const distanciaEmMetros = (lat1, lon1, lat2, lon2) => {
  const rad = (grau) => (Number(grau) * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(a)));
};

// Local ativo mais próximo da posição: { local, distancia, dentro }.
// Sem nenhum local cadastrado: { local: null, distancia: null, dentro: true }
// (não tem com o que comparar, então não cobra justificativa).
export const localMaisProximo = (latitude, longitude, locais) => {
  let melhor = null;
  for (const local of locais) {
    const distancia = distanciaEmMetros(latitude, longitude, local.latitude, local.longitude);
    if (!melhor || distancia < melhor.distancia) melhor = { local, distancia };
  }
  if (!melhor) return { local: null, distancia: null, dentro: true };
  return { ...melhor, dentro: melhor.distancia <= Number(melhor.local.raioMetros || 0) };
};

// Coordenadas dentro de um texto/link do Google Maps. Prioridade: o pino do
// lugar (!3d-23.5!4d-46.6), depois ?q=/ll=, depois o centro da tela (@lat,lng)
// e por fim "lat, lng" solto. null se não achar.
export const extrairCoordenadas = (texto) => {
  const conteudo = decodeURIComponent(String(texto || "").replace(/\+/g, " "));
  const padroes = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|query|ll|center|destination)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/,
    /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
    /(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/,
  ];
  for (const padrao of padroes) {
    const achou = conteudo.match(padrao);
    if (achou) {
      const latitude = Number(achou[1]);
      const longitude = Number(achou[2]);
      if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude };
    }
  }
  return null;
};

// Quais batidas podem vir agora, dada a última batida válida
export const proximasBatidas = (ultima, agora = new Date()) => {
  if (!ultima || ultima.tipo === "SAIDA") return ["ENTRADA"];
  const horasAberta = (agora.getTime() - new Date(ultima.dataHora).getTime()) / UMA_HORA;
  if (horasAberta > HORAS_JORNADA_ESQUECIDA) return ["ENTRADA"];
  if (ultima.tipo === "ENTRADA") return ["SAIDA_ALMOCO", "SAIDA"];
  if (ultima.tipo === "SAIDA_ALMOCO") return ["VOLTA_ALMOCO"];
  return ["SAIDA"];
};

const ABRE = new Set(["ENTRADA", "VOLTA_ALMOCO"]);
const FECHA = new Set(["SAIDA_ALMOCO", "SAIDA"]);

// Que tipo de dia é e qual regra de pagamento vale. Sábado, domingo e
// feriado com "já no salário" seguem a escala (dia normal ou folga).
export const categoriaDoDia = (config, dia, feriados = new Map()) => {
  const feriadoNome = feriados.get(dia) || null;
  const semana = diaDaSemana(dia);
  const especial = feriadoNome ? "feriado" : semana === 6 ? "sabado" : semana === 0 ? "domingo" : null;
  if (especial && config.regras[especial].tipo !== "SALARIO") {
    return { categoria: especial, regra: config.regras[especial], feriadoNome };
  }
  const categoria = ehDiaDeTrabalho(config, dia) ? "normal" : "folga";
  return { categoria, regra: config.regras[categoria], feriadoNome };
};

// Resumo de um dia de trabalho. `batidas`: as válidas do dia.
// situacao: FUTURO, SEM_CADASTRO, FERIAS, FOLGA, FERIADO, AGUARDANDO (hoje,
// ainda não bateu), FALTA, EM_ANDAMENTO, INCOMPLETO ou COMPLETO.
// `ferias`: Map dia -> { calendario, ... } dos dias de férias do funcionário
// (contábeis ou informais). Dia de férias não tem jornada: trabalhar nele
// paga como folga.
// Pagamento do dia fechado: extraMinutos (com extraPercentual), diaria
// (com valorDiaria) ou naoPagoMinutos (horas a mais já no salário).
// saldoMinutos: extra (+) ou débito (-); null enquanto aberto/incompleto.
export const resumirDia = ({ dia, batidas, config, agora = new Date(), feriados = new Map(), ferias = new Map() }) => {
  const ordenadas = [...batidas].sort((a, b) => new Date(a.dataHora) - new Date(b.dataHora));
  const hoje = diaEmBrasilia(agora);
  const feriasDia = ferias.get(dia) || null;
  let { categoria, regra, feriadoNome } = categoriaDoDia(config, dia, feriados);
  if (feriasDia && categoria === "normal") {
    categoria = "folga";
    regra = config.regras.folga;
  }
  // Só o dia normal tem jornada a cumprir (falta e débito)
  const diaDeTrabalho = categoria === "normal";
  const antesDoCadastro = Boolean(config.desde && dia < config.desde);
  const esperadoMinutos = diaDeTrabalho && !antesDoCadastro ? config.jornadaMinutos : 0;

  let trabalhado = 0;
  let almoco = 0;
  let abertoDesde = null;
  let saidaAlmoco = null;
  let foraDeOrdem = false;

  for (const batida of ordenadas) {
    if (ABRE.has(batida.tipo)) {
      if (abertoDesde) foraDeOrdem = true;
      if (batida.tipo === "VOLTA_ALMOCO" && saidaAlmoco) {
        almoco += minutosEntre(saidaAlmoco, batida.dataHora);
        saidaAlmoco = null;
      }
      abertoDesde = batida.dataHora;
    } else if (FECHA.has(batida.tipo)) {
      if (!abertoDesde) {
        foraDeOrdem = true;
        continue;
      }
      trabalhado += minutosEntre(abertoDesde, batida.dataHora);
      abertoDesde = null;
      if (batida.tipo === "SAIDA_ALMOCO") saidaAlmoco = batida.dataHora;
    }
  }

  const ultima = ordenadas[ordenadas.length - 1] || null;
  const aberto = Boolean(ultima) && ultima.tipo !== "SAIDA";
  const emAndamento = aberto && proximasBatidas(ultima, agora)[0] !== "ENTRADA";
  const incompleto = (aberto && !emAndamento) || foraDeOrdem;

  // Em andamento: conta até agora (só pra mostrar; o pagamento sai no fim)
  const trabalhadoMinutos =
    trabalhado + (emAndamento && abertoDesde ? minutosEntre(abertoDesde, agora) : 0);
  const almocoMinutos = almoco + (emAndamento && saidaAlmoco ? minutosEntre(saidaAlmoco, agora) : 0);

  let situacao;
  if (ordenadas.length === 0) {
    if (dia > hoje) situacao = "FUTURO";
    else if (antesDoCadastro) situacao = "SEM_CADASTRO";
    else if (feriasDia) situacao = "FERIAS";
    else if (!diaDeTrabalho) situacao = categoria === "feriado" ? "FERIADO" : "FOLGA";
    else situacao = dia === hoje ? "AGUARDANDO" : "FALTA";
  } else if (emAndamento) situacao = "EM_ANDAMENTO";
  else if (incompleto) situacao = "INCOMPLETO";
  else situacao = "COMPLETO";

  let extraMinutos = 0;
  let extraPercentual = null;
  let debitoMinutos = 0;
  let naoPagoMinutos = 0;
  let diaria = false;
  let valorDiaria = 0;
  if (situacao === "COMPLETO") {
    if (diaDeTrabalho) {
      const diferenca = trabalhado - esperadoMinutos;
      if (diferenca > TOLERANCIA_MIN) {
        if (regra.tipo === "HORA_EXTRA") {
          extraMinutos = diferenca;
          extraPercentual = regra.percentual;
        } else naoPagoMinutos = diferenca;
      } else if (diferenca < -TOLERANCIA_MIN) debitoMinutos = -diferenca;
    } else if (regra.tipo === "HORA_EXTRA") {
      // Sábado/domingo/feriado/folga pagos à parte: todas as horas são extra
      extraMinutos = trabalhado;
      extraPercentual = regra.percentual;
    } else if (regra.tipo === "DIARIA") {
      diaria = true;
      valorDiaria = regra.valor || config.valores.valorDiaria || 0;
    } else naoPagoMinutos = trabalhado;
  } else if (situacao === "FALTA") debitoMinutos = esperadoMinutos;

  // Em R$: hora extra = horas x valor da hora x (1 + %); almoço por dia trabalhado
  const valorExtra = extraMinutos
    ? Number(((extraMinutos / 60) * (config.valores.valorHora || 0) * (1 + (extraPercentual || 0) / 100)).toFixed(2))
    : 0;
  const valorAlmoco = ordenadas.length ? config.valores.valorAlmoco || 0 : 0;

  const fechado = ["COMPLETO", "FALTA", "FERIAS", "FOLGA", "FERIADO", "SEM_CADASTRO"].includes(situacao);
  const saldoMinutos = fechado ? extraMinutos - debitoMinutos : null;

  // Atraso na entrada (dia normal com horário de entrada no cadastro)
  const primeiraEntrada = ordenadas.find((b) => b.tipo === "ENTRADA");
  let atrasoMinutos = 0;
  if (primeiraEntrada && diaDeTrabalho && config.horarioEntrada) {
    const atraso = minutosEntre(momentoEmBrasilia(dia, config.horarioEntrada), primeiraEntrada.dataHora);
    if (atraso > TOLERANCIA_MIN) atrasoMinutos = atraso;
  }

  const foraDoLocal = ordenadas.filter((b) => b.foraDoLocal).length;
  const ajustes = ordenadas.filter((b) => b.origem === "AJUSTE").length;

  const avisos = [];
  if (situacao === "INCOMPLETO") {
    avisos.push(foraDeOrdem ? "Batidas fora de ordem" : "Esqueceu de bater a saída");
  }
  if (situacao === "FALTA") avisos.push("Falta: não bateu o ponto");
  if (atrasoMinutos) avisos.push(`Chegou ${atrasoMinutos} min atrasado`);
  if (situacao === "COMPLETO" && trabalhado > 6 * 60) {
    if (!ordenadas.some((b) => b.tipo === "SAIDA_ALMOCO")) avisos.push("Não registrou almoço");
    else if (almoco < config.almocoMinutos - TOLERANCIA_MIN) avisos.push(`Almoço curto: ${almoco} min`);
  }
  if (almocoMinutos > config.almocoMinutos + TOLERANCIA_MIN) {
    avisos.push(`Almoço longo: ${almocoMinutos} min (combinado ${config.almocoMinutos})`);
  }
  if (foraDoLocal) avisos.push(`${foraDoLocal} batida(s) longe da loja`);
  if (ordenadas.length && feriasDia) avisos.push("Trabalhou num dia de férias");
  else if (ordenadas.length && !diaDeTrabalho) {
    avisos.push(`${ROTULO_CATEGORIA[categoria]}${feriadoNome ? ` (${feriadoNome})` : ""}: ${descreverRegra(regra, config.valores)}`);
  }
  if (naoPagoMinutos && diaDeTrabalho) avisos.push(`Passou ${naoPagoMinutos} min da jornada (já incluso no salário)`);

  return {
    dia,
    diaDaSemana: diaDaSemana(dia),
    categoria,
    feriadoNome,
    ferias: feriasDia ? { calendario: feriasDia.calendario } : null,
    diaDeTrabalho,
    batidas: ordenadas,
    situacao,
    esperadoMinutos,
    trabalhadoMinutos,
    almocoMinutos,
    extraMinutos,
    extraPercentual,
    debitoMinutos,
    naoPagoMinutos,
    diaria,
    valorDiaria,
    valorExtra,
    valorAlmoco,
    saldoMinutos,
    atrasoMinutos,
    foraDoLocal,
    ajustes,
    avisos,
    // Para o relógio ao vivo na tela: desde quando está trabalhando/almoçando
    abertoDesde: emAndamento ? abertoDesde : null,
    almocoDesde: emAndamento && ultima?.tipo === "SAIDA_ALMOCO" ? ultima.dataHora : null,
  };
};

// Mês inteiro de um funcionário (dias futuros aparecem como FUTURO) e totais
export const montarMes = ({ mes, batidas, config, agora = new Date(), feriados = new Map(), ferias = new Map() }) => {
  const { inicio, fim } = limitesDoMes(mes);
  const porDia = new Map();
  for (const batida of batidas) {
    if (!porDia.has(batida.dataReferencia)) porDia.set(batida.dataReferencia, []);
    porDia.get(batida.dataReferencia).push(batida);
  }

  const dias = [];
  for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
    dias.push(resumirDia({ dia, batidas: porDia.get(dia) || [], config, agora, feriados, ferias }));
  }

  const soma = (fn) => dias.reduce((total, d) => total + fn(d), 0);
  // Extras separadas por percentual: { "50": 200, "100": 480 }
  const extrasPorPercentual = {};
  for (const d of dias) {
    if (d.extraMinutos) extrasPorPercentual[d.extraPercentual] = (extrasPorPercentual[d.extraPercentual] || 0) + d.extraMinutos;
  }
  const totais = {
    trabalhadoMinutos: soma((d) => d.trabalhadoMinutos),
    previstoMesMinutos: soma((d) => d.esperadoMinutos),
    saldoMinutos: soma((d) => d.saldoMinutos || 0),
    extraMinutos: soma((d) => d.extraMinutos),
    extrasPorPercentual,
    debitoMinutos: soma((d) => d.debitoMinutos),
    naoPagoMinutos: soma((d) => d.naoPagoMinutos),
    diarias: soma((d) => (d.diaria ? 1 : 0)),
    valorDiarias: Number(soma((d) => (d.diaria ? d.valorDiaria : 0)).toFixed(2)),
    valorExtras: Number(soma((d) => d.valorExtra).toFixed(2)),
    valorAlmocos: Number(soma((d) => d.valorAlmoco).toFixed(2)),
    diasTrabalhados: soma((d) => (d.batidas.length ? 1 : 0)),
    faltas: soma((d) => (d.situacao === "FALTA" ? 1 : 0)),
    diasFerias: soma((d) => (d.ferias ? 1 : 0)),
    pendencias: soma((d) => (d.situacao === "INCOMPLETO" ? 1 : 0)),
    atrasos: soma((d) => (d.atrasoMinutos ? 1 : 0)),
    atrasoMinutos: soma((d) => d.atrasoMinutos),
    foraDoLocal: soma((d) => d.foraDoLocal),
    ajustes: soma((d) => d.ajustes),
  };
  totais.valorTotal = Number((totais.valorExtras + totais.valorDiarias + totais.valorAlmocos).toFixed(2));
  return { mes, inicio, fim, dias, totais, regras: config.regras, valores: config.valores };
};
