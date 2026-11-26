import express from "express";
import {
  buscarLeitorParaSuporte,
  consultarStatusLeitor,
  consultarTransacoesLeitor,
  enviarCreditoLeitor,
  favoritarLeitor,
  listarMaquinasCadastradasParaSuporte,
  listarMeusLeitores,
} from "../controllers/machinePaySuporteController.js";
import {
  autenticar,
  autorizarRole,
  registrarLog,
} from "../middlewares/auth.js";

// Montado em /machine-pay/suporte, antes do router /machine-pay (que só aceita
// ADMIN e MACHINEPAY).
const router = express.Router();

router.use(autenticar);

// Cadastro do usuário SUPORTE (tela de usuários) — só ADMIN
router.get(
  "/admin/maquinas-cadastradas",
  autorizarRole("ADMIN"),
  listarMaquinasCadastradasParaSuporte,
);
router.get("/admin/buscar/:sistema/:posId", autorizarRole("ADMIN"), buscarLeitorParaSuporte);

// Página Machine Pay do suporte — só os leitores liberados para ele.
// :sistema = MACHINE_PAY ou COMPACT_PAY
router.get("/leitores", autorizarRole("SUPORTE"), listarMeusLeitores);
router.get("/leitores/:sistema/:posId/status", autorizarRole("SUPORTE"), consultarStatusLeitor);
router.get(
  "/leitores/:sistema/:posId/transacoes",
  autorizarRole("SUPORTE"),
  consultarTransacoesLeitor,
);
router.patch(
  "/leitores/:sistema/:posId/favorito",
  autorizarRole("SUPORTE"),
  favoritarLeitor,
);
router.post(
  "/leitores/:sistema/:posId/creditos",
  autorizarRole("SUPORTE"),
  registrarLog("CREDITO_MACHINE_PAY_SUPORTE", "UsuarioMachinePay"),
  enviarCreditoLeitor,
);

export default router;
