import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Tarefa do calendário. Quem cria escolhe o dia (ou período) e as pessoas;
// elas aceitam (ou recusam) e marcam Feito. Status:
//   PENDENTE (esperando aceite) -> ACEITA -> FEITA; RECUSADA; CANCELADA.
// Sem pessoas = tarefa "de todo mundo"/lembrete: o admin marca Feito direto
// ou escolhe alguém depois. Tarefas automáticas (origem) nascem do sistema
// (fechamento do mês, férias vencendo, manutenção com prazo).
const Tarefa = sequelize.define(
  "Tarefa",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Número que aparece na tela: TAR-0001
    codigo: {
      type: DataTypes.VIRTUAL,
      get() {
        const id = this.getDataValue("id");
        return id ? `TAR-${String(id).padStart(4, "0")}` : null;
      },
    },
    titulo: { type: DataTypes.STRING(200), allowNull: false },
    descricao: { type: DataTypes.TEXT, allowNull: true },
    // Dia da tarefa (ou o 1º dia, se tiver dataFim)
    data: { type: DataTypes.DATEONLY, allowNull: false },
    // Tarefa de período: o prazo passa a ser o último dia
    dataFim: { type: DataTypes.DATEONLY, allowNull: true, field: "data_fim" },
    // "HH:MM" opcional
    hora: { type: DataTypes.STRING(5), allowNull: true },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "PENDENTE" },
    // Pessoas da tarefa; qualquer uma aceita e marca Feito
    pessoasIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "pessoas_ids" },
    criadoPorId: { type: DataTypes.UUID, allowNull: true, field: "criado_por_id" },
    aceitaEm: { type: DataTypes.DATE, allowNull: true, field: "aceita_em" },
    aceitaPorId: { type: DataTypes.UUID, allowNull: true, field: "aceita_por_id" },
    feitaEm: { type: DataTypes.DATE, allowNull: true, field: "feita_em" },
    feitaPorId: { type: DataTypes.UUID, allowNull: true, field: "feita_por_id" },
    motivoRecusa: { type: DataTypes.TEXT, allowNull: true, field: "motivo_recusa" },
    // Tarefa do sistema: "FECHAMENTO:2026-11", "FERIAS:<usuarioId>:<periodo>",
    // "MANUTENCAO:<id>". Evita criar a mesma duas vezes.
    origem: { type: DataTypes.STRING(120), allowNull: true },
    automatica: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Tela do sistema ligada à tarefa (ex.: /registrar-dinheiro)
    link: { type: DataTypes.STRING(200), allowNull: true },
    // Gerada por uma repetição; mover/editar muda só este dia
    repeticaoId: { type: DataTypes.INTEGER, allowNull: true, field: "repeticao_id" },
    // [{ em, porId, porNome, acao, detalhe }]
    historico: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  {
    tableName: "tarefas",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ fields: ["data"] }, { fields: ["status"] }, { fields: ["origem"] }, { fields: ["repeticao_id"] }],
  },
);

export default Tarefa;
