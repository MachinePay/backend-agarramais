import express from "express";
import registroDinheiroController from "../controllers/registroDinheiroController.js";
import { autenticar } from "../middlewares/auth.js";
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
// Pay/CompactPay: só com login ou com a chave da IA Central)
router.post("/", autenticar, registroDinheiroController.criar);

// GET /registro-dinheiro
router.get("/", autenticar, registroDinheiroController.listar);

export default router;
