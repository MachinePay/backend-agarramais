import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Feriado cadastrado pelo admin (municipal, estadual, emenda...). Os
// nacionais são calculados em utils/ponto.js e não ficam no banco.
const FeriadoPonto = sequelize.define(
  "FeriadoPonto",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    data: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      unique: true,
    },
    nome: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
  },
  {
    tableName: "feriados_ponto",
    timestamps: true,
  },
);

export default FeriadoPonto;
