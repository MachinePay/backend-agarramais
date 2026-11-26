import {
  Usuario,
  UsuarioLoja,
  UsuarioMachinePay,
  Loja,
  Maquina,
} from "../models/index.js";
import { Op } from "sequelize";
import { ROLES, ROLES_COM_LOJAS } from "../constants/roles.js";
import {
  SISTEMAS,
  idValido,
  normalizarPosId,
} from "../services/machinePaySuporteService.js";

// Cargo que recebe leitores Machine Pay liberados no cadastro.
const ROLE_COM_MACHINE_PAY = "SUPORTE";

const includePermissoes = [
  {
    model: UsuarioLoja,
    as: "permissoesLojas",
    include: [{ model: Loja, attributes: ["id", "nome"] }],
  },
  {
    model: UsuarioMachinePay,
    as: "machinePayPermitidos",
    attributes: ["id", "sistema", "posId", "nome", "usrId", "origem"],
  },
];

// "SISTEMA:id" das máquinas da Agarramais: em uso (ativas, loja ativa) e as
// que só aparecem em máquinas desativadas (essas não são liberadas).
async function idsDasMaquinas() {
  const maquinas = await Maquina.findAll({
    where: {
      [Op.or]: [
        { machinePayPosId: { [Op.ne]: null } },
        { compactPayId: { [Op.ne]: null } },
      ],
    },
    attributes: ["machinePayPosId", "compactPayId", "ativo"],
    include: [{ model: Loja, as: "loja", attributes: ["ativo"] }],
  });
  const chaves = (m) =>
    [
      normalizarPosId(m.machinePayPosId) && `MACHINE_PAY:${normalizarPosId(m.machinePayPosId)}`,
      normalizarPosId(m.compactPayId) && `COMPACT_PAY:${normalizarPosId(m.compactPayId)}`,
    ].filter(Boolean);
  const emUso = (m) => Boolean(m.ativo) && m.loja?.ativo !== false;
  const usadas = new Set(maquinas.filter(emUso).flatMap(chaves));
  const desativados = new Set(
    maquinas
      .filter((m) => !emUso(m))
      .flatMap(chaves)
      .filter((chave) => !usadas.has(chave)),
  );
  return { usadas, desativados };
}

// Troca os leitores liberados do usuário pela lista recebida
// ([{ sistema, posId, nome, usrId }], sistema = MACHINE_PAY ou COMPACT_PAY).
// Cargos que não são SUPORTE ficam sem nenhum.
async function salvarMachinePayPermitidos(usuarioId, role, lista) {
  // O favorito é do próprio suporte e a conta (usr) pode ter sido descoberta
  // depois: os dois são mantidos quando o admin salva o cadastro de novo.
  const anteriores = new Map(
    (
      await UsuarioMachinePay.findAll({
        where: { usuarioId },
        attributes: ["sistema", "posId", "favorito", "usrId", "origem"],
        raw: true,
      })
    ).map((a) => [`${a.sistema}:${a.posId}`, a]),
  );
  await UsuarioMachinePay.destroy({ where: { usuarioId } });
  if (role !== ROLE_COM_MACHINE_PAY || !Array.isArray(lista)) return;

  const { usadas, desativados } = await idsDasMaquinas();

  const porChave = new Map();
  for (const item of lista) {
    const sistema = String(item?.sistema || "MACHINE_PAY").toUpperCase();
    const posId = normalizarPosId(item?.posId);
    if (!SISTEMAS.includes(sistema) || !idValido(sistema, posId)) continue;
    const chave = `${sistema}:${posId}`;
    if (porChave.has(chave) || desativados.has(chave)) continue;
    const anterior = anteriores.get(chave);
    // Veio de uma máquina que foi excluída: não volta como ID avulso.
    if (
      !usadas.has(chave) &&
      (anterior?.origem === "MAQUINA" || item.origem === "MAQUINA")
    ) {
      continue;
    }
    porChave.set(chave, {
      usuarioId,
      sistema,
      posId,
      nome: item.nome ? String(item.nome).trim().slice(0, 255) : null,
      usrId: item.usrId
        ? String(item.usrId).trim().slice(0, 50)
        : anterior?.usrId || null,
      favorito: Boolean(anterior?.favorito),
      origem: usadas.has(chave) ? "MAQUINA" : "AVULSO",
    });
  }
  if (porChave.size) {
    await UsuarioMachinePay.bulkCreate([...porChave.values()]);
  }
}

// Listar todos os usuários (apenas ADMIN)
export const listarUsuarios = async (req, res) => {
  try {
    const { role, ativo, busca } = req.query;
    const where = {};

    if (role) {
      where.role = role;
    }

    if (ativo !== undefined) {
      where.ativo = ativo === "true";
    }

    if (busca) {
      where[Op.or] = [
        { nome: { [Op.iLike]: `%${busca}%` } },
        { email: { [Op.iLike]: `%${busca}%` } },
      ];
    }

    const usuarios = await Usuario.findAll({
      where,
      include: includePermissoes,
      order: [["nome", "ASC"]],
    });

    res.json(usuarios);
  } catch (error) {
    console.error("Erro ao listar usuários:", error);
    res.status(500).json({ error: "Erro ao listar usuários" });
  }
};

// Obter usuário por ID (apenas ADMIN)
export const obterUsuario = async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id, {
      include: includePermissoes,
    });

    if (!usuario) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    res.json(usuario);
  } catch (error) {
    console.error("Erro ao obter usuário:", error);
    res.status(500).json({ error: "Erro ao obter usuário" });
  }
};

// Criar novo usuário (apenas ADMIN)
export const criarUsuario = async (req, res) => {
  try {
    const {
      nome,
      email,
      senha,
      telefone,
      role,
      lojasPermitidas,
      machinePayPermitidos,
    } = req.body;

    if (!nome || !email || !senha) {
      return res
        .status(400)
        .json({ error: "Nome, email e senha são obrigatórios" });
    }

    // Verificar se email já existe
    const usuarioExistente = await Usuario.findOne({ where: { email } });
    if (usuarioExistente) {
      return res.status(400).json({ error: "Email já cadastrado" });
    }

    // Validar role
    const roleValida = ROLES.includes(role);
    if (!roleValida) {
      return res
        .status(400)
        .json({ error: `Cargo inválido. Use ${ROLES.join(", ")}` });
    }

    // Criar usuário
    const usuario = await Usuario.create({
      nome,
      email,
      senha,
      telefone,
      role,
    });

    // Se for funcionário e tiver lojas permitidas, criar permissões
    if (
      ROLES_COM_LOJAS.includes(role) &&
      lojasPermitidas &&
      lojasPermitidas.length > 0
    ) {
      const permissoes = lojasPermitidas.map((lojaId) => ({
        usuarioId: usuario.id,
        lojaId,
        permissoes: {
          visualizar: true,
          editar: false,
          registrarMovimentacao: true,
        },
      }));

      await UsuarioLoja.bulkCreate(permissoes);
    }

    await salvarMachinePayPermitidos(usuario.id, role, machinePayPermitidos);

    // Buscar usuário completo com permissões
    const usuarioCompleto = await Usuario.findByPk(usuario.id, {
      include: includePermissoes,
    });

    res.locals.entityId = usuario.id;
    res.status(201).json(usuarioCompleto);
  } catch (error) {
    console.error("Erro ao criar usuário:", error);
    res.status(500).json({ error: "Erro ao criar usuário" });
  }
};

// Atualizar usuário (apenas ADMIN)
export const atualizarUsuario = async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);

    if (!usuario) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    const {
      nome,
      email,
      senha,
      telefone,
      role,
      ativo,
      lojasPermitidas,
      machinePayPermitidos,
    } = req.body;

    // Verificar se novo email já existe em outro usuário
    if (email && email !== usuario.email) {
      const emailExistente = await Usuario.findOne({ where: { email } });
      if (emailExistente) {
        return res.status(400).json({ error: "Email já cadastrado" });
      }
    }

    // Validar role se fornecida
    if (role && !ROLES.includes(role)) {
      return res
        .status(400)
        .json({ error: `Cargo inválido. Use ${ROLES.join(", ")}` });
    }

    // Atualizar dados básicos
    await usuario.update({
      nome: nome ?? usuario.nome,
      email: email ?? usuario.email,
      senha: senha ?? usuario.senha, // O hook beforeUpdate fará o hash se mudou
      telefone: telefone ?? usuario.telefone,
      role: role ?? usuario.role,
      ativo: ativo ?? usuario.ativo,
    });

    // Se mudou para um cargo com lojas ou atualizou lojas permitidas
    if (lojasPermitidas !== undefined) {
      // Remover permissões antigas
      await UsuarioLoja.destroy({ where: { usuarioId: usuario.id } });

      // Adicionar novas permissões (apenas cargos que trabalham por loja)
      if (
        ROLES_COM_LOJAS.includes(role || usuario.role) &&
        lojasPermitidas.length > 0
      ) {
        const permissoes = lojasPermitidas.map((lojaId) => ({
          usuarioId: usuario.id,
          lojaId,
          permissoes: {
            visualizar: true,
            editar: false,
            registrarMovimentacao: true,
          },
        }));

        await UsuarioLoja.bulkCreate(permissoes);
      }
    }

    // Leitores Machine Pay: atualiza se vieram na requisição; se o cargo
    // deixou de ser SUPORTE, remove os que existiam.
    if (machinePayPermitidos !== undefined || usuario.role !== ROLE_COM_MACHINE_PAY) {
      await salvarMachinePayPermitidos(
        usuario.id,
        usuario.role,
        machinePayPermitidos,
      );
    }

    // Buscar usuário atualizado com permissões
    const usuarioAtualizado = await Usuario.findByPk(usuario.id, {
      include: includePermissoes,
    });

    res.json(usuarioAtualizado);
  } catch (error) {
    console.error("Erro ao atualizar usuário:", error);
    res.status(500).json({ error: "Erro ao atualizar usuário" });
  }
};

// Deletar usuário (apenas ADMIN)
export const deletarUsuario = async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);

    if (!usuario) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    // Não permitir deletar a si mesmo
    if (usuario.id === req.usuario.id) {
      return res
        .status(400)
        .json({ error: "Você não pode deletar sua própria conta" });
    }

    // Soft delete
    await usuario.update({ ativo: false });

    res.json({ message: "Usuário desativado com sucesso" });
  } catch (error) {
    console.error("Erro ao deletar usuário:", error);
    res.status(500).json({ error: "Erro ao deletar usuário" });
  }
};

// Reativar usuário (apenas ADMIN)
export const reativarUsuario = async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);

    if (!usuario) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }

    await usuario.update({ ativo: true });

    res.json({ message: "Usuário reativado com sucesso", usuario });
  } catch (error) {
    console.error("Erro ao reativar usuário:", error);
    res.status(500).json({ error: "Erro ao reativar usuário" });
  }
};
