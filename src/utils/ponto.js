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

// Jornada do cadastro do funcionário
export const configPonto = (usuario) => {
  const dias = Array.isArray(usuario?.diasTrabalho)
    ? usuario.diasTrabalho.map(Number).filter((d) => d >= 0 && d <= 6)
    : DIAS_TRABALHO_PADRAO;
  return {
    jornadaMinutos: Number(usuario?.jornadaDiariaMinutos ?? 480),
    almocoMinutos: Number(usuario?.almocoMinutos ?? 60),
    diasTrabalho: dias,
    horarioEntrada: /^\d{2}:\d{2}$/.test(usuario?.horarioEntrada || "") ? usuario.horarioEntrada : null,
    // Dias antes de começar a bater ponto não contam como falta
    desde: usuario?.pontoDesde || (usuario?.createdAt ? diaEmBrasilia(usuario.createdAt) : null),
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

// Resumo de um dia de trabalho. `batidas`: as válidas do dia.
// situacao: FUTURO, SEM_CADASTRO, FOLGA, AGUARDANDO (hoje, ainda não bateu),
// FALTA, EM_ANDAMENTO, INCOMPLETO ou COMPLETO.
// saldoMinutos: extra (+) ou débito (-) do dia fechado; null enquanto aberto
// ou incompleto (precisa de ajuste).
export const resumirDia = ({ dia, batidas, config, agora = new Date() }) => {
  const ordenadas = [...batidas].sort((a, b) => new Date(a.dataHora) - new Date(b.dataHora));
  const hoje = diaEmBrasilia(agora);
  const diaDeTrabalho = ehDiaDeTrabalho(config, dia);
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

  // Em andamento: conta até agora (só pra mostrar; o saldo sai no fim do dia)
  const trabalhadoMinutos =
    trabalhado + (emAndamento && abertoDesde ? minutosEntre(abertoDesde, agora) : 0);
  const almocoMinutos = almoco + (emAndamento && saidaAlmoco ? minutosEntre(saidaAlmoco, agora) : 0);

  let situacao;
  if (ordenadas.length === 0) {
    if (dia > hoje) situacao = "FUTURO";
    else if (antesDoCadastro) situacao = "SEM_CADASTRO";
    else if (!diaDeTrabalho) situacao = "FOLGA";
    else situacao = dia === hoje ? "AGUARDANDO" : "FALTA";
  } else if (emAndamento) situacao = "EM_ANDAMENTO";
  else if (incompleto) situacao = "INCOMPLETO";
  else situacao = "COMPLETO";

  let saldoMinutos = null;
  if (situacao === "COMPLETO") {
    const diferenca = trabalhado - esperadoMinutos;
    saldoMinutos = Math.abs(diferenca) <= TOLERANCIA_MIN && diaDeTrabalho ? 0 : diferenca;
  } else if (situacao === "FALTA") saldoMinutos = -esperadoMinutos;
  else if (situacao === "FOLGA" || situacao === "SEM_CADASTRO") saldoMinutos = 0;

  // Atraso na entrada (dia de trabalho com horário de entrada no cadastro)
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
  if (ordenadas.length && !diaDeTrabalho) avisos.push("Trabalhou na folga");

  return {
    dia,
    diaDaSemana: diaDaSemana(dia),
    diaDeTrabalho,
    batidas: ordenadas,
    situacao,
    esperadoMinutos,
    trabalhadoMinutos,
    almocoMinutos,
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
export const montarMes = ({ mes, batidas, config, agora = new Date() }) => {
  const { inicio, fim } = limitesDoMes(mes);
  const porDia = new Map();
  for (const batida of batidas) {
    if (!porDia.has(batida.dataReferencia)) porDia.set(batida.dataReferencia, []);
    porDia.get(batida.dataReferencia).push(batida);
  }

  const dias = [];
  for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
    dias.push(resumirDia({ dia, batidas: porDia.get(dia) || [], config, agora }));
  }

  const soma = (fn) => dias.reduce((total, d) => total + fn(d), 0);
  const totais = {
    trabalhadoMinutos: soma((d) => d.trabalhadoMinutos),
    previstoMesMinutos: soma((d) => d.esperadoMinutos),
    saldoMinutos: soma((d) => d.saldoMinutos || 0),
    extraMinutos: soma((d) => Math.max(0, d.saldoMinutos || 0)),
    debitoMinutos: soma((d) => Math.max(0, -(d.saldoMinutos || 0))),
    diasTrabalhados: soma((d) => (d.batidas.length ? 1 : 0)),
    faltas: soma((d) => (d.situacao === "FALTA" ? 1 : 0)),
    pendencias: soma((d) => (d.situacao === "INCOMPLETO" ? 1 : 0)),
    atrasos: soma((d) => (d.atrasoMinutos ? 1 : 0)),
    atrasoMinutos: soma((d) => d.atrasoMinutos),
    foraDoLocal: soma((d) => d.foraDoLocal),
    ajustes: soma((d) => d.ajustes),
  };
  return { mes, inicio, fim, dias, totais };
};
