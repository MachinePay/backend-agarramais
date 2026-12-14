import MovimentacaoVeiculo from "./MovimentacaoVeiculo.js";
import GastoVariavel from "./GastoVariavel.js";
import Usuario from "./Usuario.js";
import Loja from "./Loja.js";
import Maquina from "./Maquina.js";
import Produto from "./Produto.js";
import Movimentacao from "./Movimentacao.js";
import MovimentacaoProduto from "./MovimentacaoProduto.js";
import LogAtividade from "./LogAtividade.js";
import UsuarioLoja from "./UsuarioLoja.js";
import UsuarioMachinePay from "./UsuarioMachinePay.js";
import EstoqueLoja from "./EstoqueLoja.js";
import MovimentacaoEstoqueLoja from "./MovimentacaoEstoqueLoja.js";
import MovimentacaoEstoqueLojaProduto from "./MovimentacaoEstoqueLojaProduto.js";
import AlertaIgnorado from "./AlertaIgnorado.js";
import Veiculo from "./Veiculo.js";
import RegistroDinheiro from "./RegistroDinheiro.js";
import GastoFixoLoja from "./GastoFixoLoja.js";
import GastoTotalFixoLoja from "./GastoTotalFixoLoja.js";
import FechamentoMensalRelatorio from "./FechamentoMensalRelatorio.js";
import Manutencao from "./Manutencao.js";
import ManutencaoUsuario from "./ManutencaoUsuario.js";
import Sangria from "./Sangria.js";
import ListaComprasPendente from "./ListaComprasPendente.js";
import ListaComprasLoja from "./ListaComprasLoja.js";
import ListaComprasProduto from "./ListaComprasProduto.js";
import AlertaMovimentacao from "./AlertaMovimentacao.js";
import NotificacaoMudanca from "./NotificacaoMudanca.js";
import SuporteItem from "./SuporteItem.js";
import SuporteMovimentacao from "./SuporteMovimentacao.js";
import SuporteDevolucaoPendente from "./SuporteDevolucaoPendente.js";
import MachinePayColetaPendente from "./MachinePayColetaPendente.js";
import MachinePayStatus from "./MachinePayStatus.js";
import MachinePayDiario from "./MachinePayDiario.js";
import MachinePayEvento from "./MachinePayEvento.js";
import MachinePayConta from "./MachinePayConta.js";
import PedidoNotaFiscal from "./PedidoNotaFiscal.js";
import CreditoRemotoLink from "./CreditoRemotoLink.js";
import CreditoRemotoEnvio from "./CreditoRemotoEnvio.js";
import CorreiosPostagem from "./CorreiosPostagem.js";
import LocalPonto from "./LocalPonto.js";
import RegistroPonto from "./RegistroPonto.js";
import FeriadoPonto from "./FeriadoPonto.js";
import ConfigPonto from "./ConfigPonto.js";
import FeriasPonto from "./FeriasPonto.js";
import Tarefa from "./Tarefa.js";
import TarefaRepeticao from "./TarefaRepeticao.js";
import PeriodoCalendario from "./PeriodoCalendario.js";
import BlynkLeituraDiaria from "./BlynkLeituraDiaria.js";
// Movimentação de Veículo -> Veículo e Usuário
MovimentacaoVeiculo.belongsTo(Veiculo, {
  as: "veiculo",
  foreignKey: "veiculoId",
});
MovimentacaoVeiculo.belongsTo(Usuario, {
  as: "usuario",
  foreignKey: "usuarioId",
});

// Relacionamentos
MovimentacaoEstoqueLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Loja.hasMany(MovimentacaoEstoqueLoja, {
  foreignKey: "lojaId",
  as: "movimentacoesEstoque",
});

MovimentacaoEstoqueLoja.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});
Usuario.hasMany(MovimentacaoEstoqueLoja, {
  foreignKey: "usuarioId",
  as: "movimentacoesEstoque",
});

// Loja -> Máquinas
Loja.hasMany(Maquina, { foreignKey: "lojaId", as: "maquinas" });
Maquina.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });

// Máquina -> Movimentações
Maquina.hasMany(Movimentacao, { foreignKey: "maquinaId", as: "movimentacoes" });
Movimentacao.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });

// Usuário -> Movimentações
Usuario.hasMany(Movimentacao, { foreignKey: "usuarioId", as: "movimentacoes" });
Movimentacao.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

// Movimentação <-> Produtos (many-to-many)
Movimentacao.belongsToMany(Produto, {
  through: MovimentacaoProduto,
  foreignKey: "movimentacaoId",
  otherKey: "produtoId",
  as: "produtos",
});

Produto.belongsToMany(Movimentacao, {
  through: MovimentacaoProduto,
  foreignKey: "produtoId",
  otherKey: "movimentacaoId",
  as: "movimentacoes",
});

// Acesso direto à tabela intermediária
Movimentacao.hasMany(MovimentacaoProduto, {
  foreignKey: "movimentacaoId",
  as: "detalhesProdutos",
});
MovimentacaoProduto.belongsTo(Movimentacao, { foreignKey: "movimentacaoId" });
MovimentacaoProduto.belongsTo(Produto, {
  foreignKey: "produtoId",
  as: "produto",
});

// Usuário -> Logs
Usuario.hasMany(LogAtividade, { foreignKey: "usuarioId", as: "logs" });
LogAtividade.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });

// Usuário <-> Lojas (RBAC - many-to-many)
Usuario.belongsToMany(Loja, {
  through: UsuarioLoja,
  foreignKey: "usuarioId",
  otherKey: "lojaId",
  as: "lojasPermitidas",
});

Loja.belongsToMany(Usuario, {
  through: UsuarioLoja,
  foreignKey: "lojaId",
  otherKey: "usuarioId",
  as: "usuariosPermitidos",
});

// Acesso direto à tabela UsuarioLoja
Usuario.hasMany(UsuarioLoja, {
  foreignKey: "usuarioId",
  as: "permissoesLojas",
});
Loja.hasMany(UsuarioLoja, { foreignKey: "lojaId", as: "permissoesUsuarios" });
UsuarioLoja.belongsTo(Usuario, { foreignKey: "usuarioId" });
UsuarioLoja.belongsTo(Loja, { foreignKey: "lojaId" });

// Usuário SUPORTE -> leitores Machine Pay liberados
Usuario.hasMany(UsuarioMachinePay, {
  foreignKey: "usuarioId",
  as: "machinePayPermitidos",
});
UsuarioMachinePay.belongsTo(Usuario, { foreignKey: "usuarioId" });

// Loja <-> Produtos (Estoque - many-to-many)
Loja.belongsToMany(Produto, {
  through: EstoqueLoja,
  foreignKey: "lojaId",
  otherKey: "produtoId",
  as: "estoqueProdutos",
});

Produto.belongsToMany(Loja, {
  through: EstoqueLoja,
  foreignKey: "produtoId",
  otherKey: "lojaId",
  as: "estoqueLoja",
});

// Relacionamento MovimentacaoEstoqueLoja <-> Produto
MovimentacaoEstoqueLoja.hasMany(MovimentacaoEstoqueLojaProduto, {
  foreignKey: "movimentacaoEstoqueLojaId",
  as: "produtosEnviados",
});
MovimentacaoEstoqueLojaProduto.belongsTo(MovimentacaoEstoqueLoja, {
  foreignKey: "movimentacaoEstoqueLojaId",
  as: "movimentacao",
});
MovimentacaoEstoqueLojaProduto.belongsTo(Produto, {
  foreignKey: "produtoId",
  as: "produto",
});
Loja.hasMany(EstoqueLoja, {
  foreignKey: "lojaId",
  as: "estoques",
});
Produto.hasMany(EstoqueLoja, {
  foreignKey: "produtoId",
  as: "estoquesEmLojas",
});
EstoqueLoja.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
EstoqueLoja.belongsTo(Produto, { foreignKey: "produtoId", as: "produto" });

Loja.hasMany(GastoFixoLoja, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "gastosFixos",
});
GastoFixoLoja.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Loja.hasMany(GastoTotalFixoLoja, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "gastosFixosTotaisMensais",
});
GastoTotalFixoLoja.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Loja.hasMany(FechamentoMensalRelatorio, {
  foreignKey: "lojaId",
  sourceKey: "id",
  as: "fechamentosMensaisRelatorio",
});
FechamentoMensalRelatorio.belongsTo(Loja, {
  foreignKey: "lojaId",
  targetKey: "id",
  as: "loja",
});

Usuario.hasMany(FechamentoMensalRelatorio, {
  foreignKey: "fechadoPorUsuarioId",
  sourceKey: "id",
  as: "fechamentosMensaisCriados",
});
FechamentoMensalRelatorio.belongsTo(Usuario, {
  foreignKey: "fechadoPorUsuarioId",
  targetKey: "id",
  as: "fechadoPor",
});

Usuario.hasMany(Manutencao, {
  foreignKey: "criadoPorId",
  as: "manutencoesCriadas",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});

Usuario.hasMany(Manutencao, {
  foreignKey: "resolvidoPorId",
  as: "manutencoesResolvidas",
});
Manutencao.belongsTo(Usuario, {
  foreignKey: "resolvidoPorId",
  as: "resolvidoPor",
});

Manutencao.belongsToMany(Usuario, {
  through: ManutencaoUsuario,
  foreignKey: "manutencaoId",
  otherKey: "usuarioId",
  as: "funcionariosPermitidos",
});

Usuario.belongsToMany(Manutencao, {
  through: ManutencaoUsuario,
  foreignKey: "usuarioId",
  otherKey: "manutencaoId",
  as: "manutencoesPermitidas",
});

Manutencao.hasMany(ManutencaoUsuario, {
  foreignKey: "manutencaoId",
  as: "vinculosUsuarios",
});
ManutencaoUsuario.belongsTo(Manutencao, { foreignKey: "manutencaoId" });
ManutencaoUsuario.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

Loja.hasMany(Manutencao, {
  foreignKey: "lojaId",
  as: "manutencoes",
});
Manutencao.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});
Manutencao.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});

AlertaMovimentacao.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});
AlertaMovimentacao.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});
AlertaMovimentacao.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});
AlertaMovimentacao.belongsTo(Usuario, {
  foreignKey: "resolvidoPorId",
  as: "resolvidoPor",
});

NotificacaoMudanca.belongsTo(Maquina, { foreignKey: "maquinaId", as: "maquina" });
NotificacaoMudanca.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
NotificacaoMudanca.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
NotificacaoMudanca.belongsTo(Usuario, {
  foreignKey: "resolvidoPorId",
  as: "resolvidoPor",
});
NotificacaoMudanca.belongsTo(Produto, {
  foreignKey: "produtoAnteriorId",
  as: "produtoAnterior",
});
NotificacaoMudanca.belongsTo(Produto, {
  foreignKey: "produtoNovoId",
  as: "produtoNovo",
});

Loja.hasMany(Sangria, {
  foreignKey: "lojaId",
  as: "sangrias",
});
Sangria.belongsTo(Loja, {
  foreignKey: "lojaId",
  as: "loja",
});

Usuario.hasMany(Sangria, {
  foreignKey: "usuarioId",
  as: "sangriasCriadas",
});
Sangria.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

GastoVariavel.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
GastoVariavel.belongsTo(Veiculo, { foreignKey: "veiculoId", as: "veiculo" });
Usuario.hasMany(GastoVariavel, {
  foreignKey: "usuarioId",
  as: "gastosVariaveis",
});
Veiculo.hasMany(GastoVariavel, {
  foreignKey: "veiculoId",
  as: "gastosVariaveis",
});

// Lista de Compras Pendentes
ListaComprasPendente.hasMany(ListaComprasLoja, {
  foreignKey: "listaId",
  as: "lojas",
  onDelete: "CASCADE",
});
ListaComprasLoja.belongsTo(ListaComprasPendente, {
  foreignKey: "listaId",
  as: "lista",
});

ListaComprasLoja.hasMany(ListaComprasProduto, {
  foreignKey: "listaLojaId",
  as: "produtos",
  onDelete: "CASCADE",
});
ListaComprasProduto.belongsTo(ListaComprasLoja, {
  foreignKey: "listaLojaId",
  as: "listaLoja",
});

// Suporte Técnico - Item <-> Movimentações
SuporteItem.hasMany(SuporteMovimentacao, {
  foreignKey: "itemId",
  as: "movimentacoes",
});
SuporteMovimentacao.belongsTo(SuporteItem, {
  foreignKey: "itemId",
  as: "item",
});

SuporteItem.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});
Usuario.hasMany(SuporteItem, {
  foreignKey: "criadoPorId",
  as: "itensSuporteCriados",
});

SuporteMovimentacao.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});
Usuario.hasMany(SuporteMovimentacao, {
  foreignKey: "usuarioId",
  as: "movimentacoesSuporte",
});

// Suporte Técnico - Devoluções pendentes (geradas por saídas de troca)
SuporteItem.hasMany(SuporteDevolucaoPendente, {
  foreignKey: "itemId",
  as: "devolucoesPendentes",
});
SuporteDevolucaoPendente.belongsTo(SuporteItem, {
  foreignKey: "itemId",
  as: "item",
});

SuporteMovimentacao.hasOne(SuporteDevolucaoPendente, {
  foreignKey: "movimentacaoOrigemId",
  as: "devolucaoGerada",
});
SuporteDevolucaoPendente.belongsTo(SuporteMovimentacao, {
  foreignKey: "movimentacaoOrigemId",
  as: "movimentacaoOrigem",
});

SuporteMovimentacao.hasOne(SuporteDevolucaoPendente, {
  foreignKey: "movimentacaoResolucaoId",
  as: "devolucaoResolvida",
});
SuporteDevolucaoPendente.belongsTo(SuporteMovimentacao, {
  foreignKey: "movimentacaoResolucaoId",
  as: "movimentacaoResolucao",
});

SuporteDevolucaoPendente.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});
Usuario.hasMany(SuporteDevolucaoPendente, {
  foreignKey: "criadoPorId",
  as: "devolucoesPendentesCriadas",
});

// Máquina -> Coleta pendente da Machine Pay (dados preservados de
// fechamentos que já zeraram o extrato na Machine Pay)
Maquina.hasOne(MachinePayColetaPendente, {
  foreignKey: "maquinaId",
  as: "coletaPendenteMachinePay",
});
MachinePayColetaPendente.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});

// Usuário -> Pedidos/Notas Fiscais (controle comercial)
Usuario.hasMany(PedidoNotaFiscal, {
  foreignKey: "usuarioId",
  as: "pedidosNotasFiscais",
});
PedidoNotaFiscal.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

// Link de crédito remoto -> Envios (cada crédito mandado pelo link)
CreditoRemotoLink.hasMany(CreditoRemotoEnvio, {
  foreignKey: "linkId",
  as: "envios",
});
CreditoRemotoEnvio.belongsTo(CreditoRemotoLink, {
  foreignKey: "linkId",
  as: "link",
});
CreditoRemotoEnvio.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});
CreditoRemotoLink.belongsTo(Maquina, {
  foreignKey: "maquinaId",
  as: "maquina",
});
CreditoRemotoLink.belongsTo(Usuario, {
  foreignKey: "criadoPorId",
  as: "criadoPor",
});

// Postagens VIPP (aba Correios) -> usuário que gravou
CorreiosPostagem.belongsTo(Usuario, {
  foreignKey: "usuarioId",
  as: "usuario",
});

// Ponto (perfil GIRAKIDS)
RegistroPonto.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
RegistroPonto.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
RegistroPonto.belongsTo(Usuario, { foreignKey: "removidaPorId", as: "removidaPor" });
RegistroPonto.belongsTo(LocalPonto, { foreignKey: "localPontoId", as: "local" });
Usuario.hasMany(RegistroPonto, { foreignKey: "usuarioId", as: "registrosPonto" });
FeriasPonto.belongsTo(Usuario, { foreignKey: "usuarioId", as: "usuario" });
FeriasPonto.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
Tarefa.belongsTo(Usuario, { foreignKey: "criadoPorId", as: "criadoPor" });
Tarefa.belongsTo(Usuario, { foreignKey: "feitaPorId", as: "feitaPor" });
Tarefa.belongsTo(Loja, { foreignKey: "lojaId", as: "loja" });
Tarefa.belongsTo(TarefaRepeticao, { foreignKey: "repeticaoId", as: "repeticao" });

export {
  ConfigPonto,
  FeriasPonto,
  Tarefa,
  TarefaRepeticao,
  PeriodoCalendario,
  BlynkLeituraDiaria,
  FeriadoPonto,
  LocalPonto,
  RegistroPonto,
  Usuario,
  Loja,
  Maquina,
  Produto,
  Movimentacao,
  MovimentacaoProduto,
  LogAtividade,
  UsuarioLoja,
  UsuarioMachinePay,
  EstoqueLoja,
  MovimentacaoEstoqueLoja,
  MovimentacaoEstoqueLojaProduto,
  AlertaIgnorado,
  Veiculo,
  MovimentacaoVeiculo,
  RegistroDinheiro,
  GastoVariavel,
  GastoFixoLoja,
  GastoTotalFixoLoja,
  FechamentoMensalRelatorio,
  Manutencao,
  ManutencaoUsuario,
  Sangria,
  ListaComprasPendente,
  ListaComprasLoja,
  ListaComprasProduto,
  AlertaMovimentacao,
  NotificacaoMudanca,
  SuporteItem,
  SuporteMovimentacao,
  SuporteDevolucaoPendente,
  MachinePayColetaPendente,
  MachinePayStatus,
  MachinePayDiario,
  MachinePayEvento,
  MachinePayConta,
  PedidoNotaFiscal,
  CreditoRemotoLink,
  CreditoRemotoEnvio,
  CorreiosPostagem,
};
