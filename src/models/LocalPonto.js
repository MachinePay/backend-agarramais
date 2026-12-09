import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Loja (ou outro lugar) onde o ponto deve ser batido. A batida é comparada
// com o local ativo mais próximo: fora do raio, o funcionário precisa
// justificar e a batida aparece em vermelho para o admin.
const LocalPonto = sequelize.define(
  "LocalPonto",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    nome: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    latitude: {
      type: DataTypes.DECIMAL(10, 7),
      allowNull: false,
    },
    longitude: {
      type: DataTypes.DECIMAL(10, 7),
      allowNull: false,
    },
    raioMetros: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 150,
      field: "raio_metros",
    },
    ativo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "locais_ponto",
    timestamps: true,
  },
);

export default LocalPonto;
