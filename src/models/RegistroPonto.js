import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Batida de ponto. Nunca é apagada nem alterada: a correção do admin vira uma
// batida nova (origem AJUSTE) e a errada fica marcada como removida, com quem
// removeu e o motivo. Assim o histórico original sempre existe.
const RegistroPonto = sequelize.define(
  "RegistroPonto",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    // Número sequencial do comprovante
    nsr: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      unique: true,
    },
    usuarioId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      field: "usuario_id",
    },
    tipo: {
      type: DataTypes.STRING(20),
      allowNull: false,
      comment: "ENTRADA, SAIDA_ALMOCO, VOLTA_ALMOCO ou SAIDA",
    },
    // Hora do servidor, nunca a do celular
    dataHora: {
      type: DataTypes.DATE,
      allowNull: false,
      field: "data_hora",
    },
    // Dia de trabalho da batida (Brasília). Saída depois da meia-noite fica
    // no dia da entrada.
    dataReferencia: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_referencia",
    },
    latitude: {
      type: DataTypes.DECIMAL(10, 7),
      allowNull: true,
    },
    longitude: {
      type: DataTypes.DECIMAL(10, 7),
      allowNull: true,
    },
    precisaoMetros: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "precisao_metros",
    },
    // Local de ponto mais próximo na hora da batida e a distância até ele
    localPontoId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "locais_ponto", key: "id" },
      field: "local_ponto_id",
    },
    distanciaMetros: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "distancia_metros",
    },
    foraDoLocal: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "fora_do_local",
    },
    // Obrigatória quando bate fora do raio da loja
    justificativa: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    origem: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "FUNCIONARIO",
      comment: "FUNCIONARIO (bateu no celular) ou AJUSTE (lançada pelo admin)",
    },
    criadoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "usuarios", key: "id" },
      field: "criado_por_id",
    },
    motivoAjuste: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: "motivo_ajuste",
    },
    removida: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    removidaPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "usuarios", key: "id" },
      field: "removida_por_id",
    },
    removidaEm: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "removida_em",
    },
    motivoRemocao: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: "motivo_remocao",
    },
    ip: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    dispositivo: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
  },
  {
    tableName: "registros_ponto",
    timestamps: true,
    indexes: [
      { fields: ["usuario_id", "data_referencia"] },
      { fields: ["data_hora"] },
    ],
  },
);

export default RegistroPonto;
