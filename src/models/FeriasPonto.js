import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Férias de um funcionário. calendario CONTABIL (vai para a contabilidade e
// desconta dos 30 dias do período aquisitivo) ou INFORMAL (dias combinados,
// não vão para a contabilidade). tipo GOZO (dias tirados, com início e fim)
// ou VENDIDO (abono pecuniário: só a quantidade de dias, só no contábil).
// Só o INFORMAL vale para o ponto; férias contábeis tiradas ganham uma cópia
// informal (contabilId) que pode ser mudada à parte.
const FeriasPonto = sequelize.define(
  "FeriasPonto",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    usuarioId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      field: "usuario_id",
    },
    calendario: {
      type: DataTypes.STRING(10),
      allowNull: false,
      comment: "CONTABIL ou INFORMAL",
    },
    tipo: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "GOZO",
      comment: "GOZO ou VENDIDO",
    },
    dataInicio: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_inicio",
    },
    dataFim: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_fim",
    },
    // Dias corridos (gozo) ou dias vendidos
    dias: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    // Início do período aquisitivo a que as férias pertencem (só contábil)
    periodoInicio: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "periodo_inicio",
    },
    // Cópia informal criada junto com férias contábeis: aponta para elas
    contabilId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "contabil_id",
    },
    // Recesso da empresa (férias coletivas): todos os lançamentos do mesmo
    // recesso têm o mesmo recessoId (dá para remover de todo mundo junto)
    recessoId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "recesso_id",
    },
    observacao: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    criadoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "usuarios", key: "id" },
      field: "criado_por_id",
    },
  },
  {
    tableName: "ferias_ponto",
    timestamps: true,
    indexes: [{ fields: ["usuario_id", "data_inicio"] }],
  },
);

export default FeriasPonto;
