import { DataTypes } from "sequelize";
import { ROLES } from "../constants/roles.js";
import { sequelize } from "../database/connection.js";
import bcrypt from "bcryptjs";

const Usuario = sequelize.define(
  "Usuario",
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
    email: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
      validate: {
        isEmail: true,
      },
    },
    senha: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    role: {
      type: DataTypes.ENUM(...ROLES),
      allowNull: false,
      defaultValue: "OPERADOR",
    },
    telefone: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },
    ativo: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    // Bate ponto (qualquer perfil). O perfil GIRAKIDS sempre bate.
    batePonto: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "bate_ponto",
    },
    // Dia em que passou a bater ponto: antes dele não conta falta
    pontoDesde: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "ponto_desde",
    },
    // Data de admissão: base dos períodos aquisitivos das férias
    dataAdmissao: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_admissao",
    },
    // Jornada combinada com o funcionário (para o ponto)
    jornadaDiariaMinutos: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 480,
      field: "jornada_diaria_minutos",
    },
    almocoMinutos: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 60,
      field: "almoco_minutos",
    },
    // Dias da semana de trabalho (0 = domingo ... 6 = sábado)
    diasTrabalho: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [1, 2, 3, 4, 5, 6],
      field: "dias_trabalho",
    },
    // "09:00": a partir dele (+ tolerância) aparece como atrasado
    horarioEntrada: {
      type: DataTypes.STRING(5),
      allowNull: true,
      field: "horario_entrada",
    },
    // Exceções deste funcionário em como pagar cada tipo de dia (normal,
    // sábado, domingo, feriado, folga). Categoria ausente = padrão da empresa.
    regrasPonto: {
      type: DataTypes.JSONB,
      allowNull: true,
      field: "regras_ponto",
    },
    // Valores só deste funcionário (valorHora, valorDiaria, valorAlmoco).
    // Campo ausente = usa o valor padrão da empresa.
    valoresPonto: {
      type: DataTypes.JSONB,
      allowNull: true,
      field: "valores_ponto",
    },
    // Salário mensal: base do valor da hora extra (salário / horas do mês)
    salario: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },
    // "18:00": com a entrada e o almoço, define as horas por dia
    horarioSaida: {
      type: DataTypes.STRING(5),
      allowNull: true,
      field: "horario_saida",
    },
  },
  {
    tableName: "usuarios",
    timestamps: true,
    hooks: {
      beforeCreate: async (usuario) => {
        if (usuario.senha) {
          usuario.senha = await bcrypt.hash(usuario.senha, 10);
        }
      },
      beforeUpdate: async (usuario) => {
        if (usuario.changed("senha")) {
          usuario.senha = await bcrypt.hash(usuario.senha, 10);
        }
      },
    },
  }
);

// Método para verificar senha
Usuario.prototype.verificarSenha = async function (senha) {
  return await bcrypt.compare(senha, this.senha);
};

// Método para esconder senha ao serializar
Usuario.prototype.toJSON = function () {
  const values = { ...this.get() };
  delete values.senha;
  return values;
};

export default Usuario;
