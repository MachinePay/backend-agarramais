import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Leitores Machine Pay (POS ID) liberados para um usuário SUPORTE. Na página
// Machine Pay do suporte ele vê só estes: status online, envio de crédito e se
// o pulso chegou. O POS ID não precisa estar cadastrado numa máquina do
// sistema; o nome vem do painel Machine Pay no momento em que o admin adiciona.
const UsuarioMachinePay = sequelize.define(
  "UsuarioMachinePay",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    usuarioId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "usuario_id",
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
    },
    posId: {
      type: DataTypes.STRING(50),
      allowNull: false,
      field: "pos_id",
    },
    nome: {
      type: DataTypes.STRING(255),
      comment: "Nome do ponto como aparece no painel Machine Pay",
    },
    usrId: {
      type: DataTypes.STRING(50),
      field: "usr_id",
      comment: "Conta (cliente) da Machine Pay dona do leitor, usada no status",
    },
  },
  {
    tableName: "usuario_machine_pay",
    timestamps: true,
    indexes: [{ unique: true, fields: ["usuario_id", "pos_id"] }],
  },
);

export default UsuarioMachinePay;
