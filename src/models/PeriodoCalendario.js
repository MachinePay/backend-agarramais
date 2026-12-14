import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Período marcado à mão no calendário (ex.: Natal, Black Friday, recesso).
// Só aparece como faixa colorida; não é tarefa.
const PeriodoCalendario = sequelize.define(
  "PeriodoCalendario",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    titulo: { type: DataTypes.STRING(120), allowNull: false },
    descricao: { type: DataTypes.TEXT, allowNull: true },
    dataInicio: { type: DataTypes.DATEONLY, allowNull: false, field: "data_inicio" },
    dataFim: { type: DataTypes.DATEONLY, allowNull: false, field: "data_fim" },
    cor: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "vermelho" },
    criadoPorId: { type: DataTypes.UUID, allowNull: true, field: "criado_por_id" },
  },
  { tableName: "periodos_calendario", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default PeriodoCalendario;
