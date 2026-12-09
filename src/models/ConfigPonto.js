import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Configurações do ponto da empresa, por chave. "pagamento": regras de cada
// tipo de dia e valores (hora, diária, almoço) que valem para todos, menos
// as exceções gravadas no cadastro de cada funcionário.
const ConfigPonto = sequelize.define(
  "ConfigPonto",
  {
    chave: {
      type: DataTypes.STRING(50),
      primaryKey: true,
    },
    valor: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: {},
    },
  },
  {
    tableName: "config_ponto",
    timestamps: true,
  },
);

export default ConfigPonto;
