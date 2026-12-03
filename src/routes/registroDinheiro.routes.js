import express from "express";
import registroDinheiroController from "../controllers/registroDinheiroController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";
const router = express.Router();

router.get(
  "/machine-pay",
  autenticar,
  registroDinheiroController.consultarMachinePay,
);

router.get(
  "/machine-pay-total",
  autenticar,
  registroDinheiroController.consultarMachinePayTotal,
);

// POST /registro-dinheiro (registra e dispara o fechamento na Machine
// Pay/CompactPay). Só admin — a IA Central entra pela chave como o usuário
// "Integração IA", que é ADMIN, então também pode.
router.post(
  "/",
  autenticar,
  autorizarRole("ADMIN"),
  registroDinheiroController.criar,
);

// GET /registro-dinheiro
router.get("/", autenticar, registroDinheiroController.listar);

// PUT /registro-dinheiro/:id (corrige valores e observações; só admin)
router.put(
  "/:id",
  autenticar,
  autorizarRole("ADMIN"),
  registroDinheiroController.atualizar,
);

// DELETE /registro-dinheiro/:id (apaga o registro e os gastos lançados junto;
// só admin)
router.delete(
  "/:id",
  autenticar,
  autorizarRole("ADMIN"),
  registroDinheiroController.excluir,
);

export default router;
