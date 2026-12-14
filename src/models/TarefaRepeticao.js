import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Tarefa que se repete (ex.: toda segunda, todo dia 1). O sistema cria cada
// dia como uma Tarefa (repeticaoId) até alguns dias à frente.
//   frequencia DIARIA | SEMANAL (diasSemana: 0=dom..6=sáb) | MENSAL (diaMes)
const TarefaRepeticao = sequelize.define(
  "TarefaRepeticao",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    titulo: { type: DataTypes.STRING(200), allowNull: false },
    descricao: { type: DataTypes.TEXT, allowNull: true },
    hora: { type: DataTypes.STRING(5), allowNull: true },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    pessoasIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "pessoas_ids" },
    frequencia: { type: DataTypes.STRING(10), allowNull: false },
    diasSemana: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "dias_semana" },
    diaMes: { type: DataTypes.INTEGER, allowNull: true, field: "dia_mes" },
    inicio: { type: DataTypes.DATEONLY, allowNull: false },
    // Vazio = sem fim
    fim: { type: DataTypes.DATEONLY, allowNull: true },
    ativa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    // Até que dia as tarefas já foram criadas
    geradaAte: { type: DataTypes.DATEONLY, allowNull: true, field: "gerada_ate" },
    criadoPorId: { type: DataTypes.UUID, allowNull: true, field: "criado_por_id" },
  },
  { tableName: "tarefas_repeticoes", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default TarefaRepeticao;
