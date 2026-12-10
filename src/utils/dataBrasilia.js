// Datas no horário de Brasília (America/Sao_Paulo, -03:00, sem horário de verão).
// O processo já roda com TZ=America/Sao_Paulo (ver src/index.js), então
// `new Date("AAAA-MM-DDT00:00:00")` e `setHours` já usam Brasília. O que
// continua errado é `toISOString().slice(0, 10)` (dá o dia em UTC: depois
// das 21h já é "amanhã") e datas montadas com "Z" no fim. Use estas funções.

export const FUSO_BRASILIA = "-03:00";
const TRES_HORAS = 3 * 60 * 60 * 1000;
const DIA_VALIDO = /^\d{4}-\d{2}-\d{2}$/;

// "AAAA-MM-DD" do momento informado (padrão: agora), no horário de Brasília
export const diaBrasilia = (momento = new Date()) => {
  const data = new Date(momento);
  if (Number.isNaN(data.getTime())) return null;
  return new Date(data.getTime() - TRES_HORAS).toISOString().slice(0, 10);
};

// "AAAA-MM-DD" de hoje em Brasília
export const hojeBrasilia = () => diaBrasilia(new Date());

const normalizarDia = (dia) => {
  const texto = String(dia ?? "").trim();
  if (DIA_VALIDO.test(texto)) return texto;
  return diaBrasilia(dia);
};

// 00:00:00.000 do dia em Brasília, como Date
export const inicioDoDiaBrasilia = (dia = hojeBrasilia()) => {
  const d = normalizarDia(dia);
  return d ? new Date(`${d}T00:00:00.000${FUSO_BRASILIA}`) : null;
};

// 23:59:59.999 do dia em Brasília, como Date
export const fimDoDiaBrasilia = (dia = hojeBrasilia()) => {
  const d = normalizarDia(dia);
  return d ? new Date(`${d}T23:59:59.999${FUSO_BRASILIA}`) : null;
};
