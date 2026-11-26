import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Leitores de pagamento liberados para um usuário SUPORTE: POS ID da Machine
// Pay ou ID da placa CompactPay (campo "sistema"). Na página Machine Pay do
// suporte ele vê só estes: status online, envio de crédito e se o pulso
// chegou. O ID não precisa estar cadastrado numa máquina do sistema; o nome
// vem da Machine Pay / CompactPay no momento em que o admin adiciona.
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
    sistema: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "MACHINE_PAY",
      comment: "MACHINE_PAY ou COMPACT_PAY",
    },
    posId: {
      type: DataTypes.STRING(50),
      allowNull: false,
      field: "pos_id",
      comment: "POS ID da Machine Pay ou ID da placa CompactPay",
    },
    nome: {
      type: DataTypes.STRING(255),
      comment: "Nome do ponto como aparece no painel Machine Pay",
    },
    origem: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "AVULSO",
      comment:
        "MAQUINA = ID de uma máquina da Agarramais (some se ela for desativada/excluída); AVULSO = ID de outro cliente",
    },
    favorito: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      comment: "Marcado pelo próprio suporte: aparece no topo da página",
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
    // Índice único (usuario_id, sistema, pos_id) e a coluna "sistema" em
    // bancos antigos são criados na inicialização (server.js).
  },
);

export default UsuarioMachinePay;
