import express from "express";
import blynkController from "../controllers/blynkController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";
import { ROLES_GESTAO } from "../constants/roles.js";

// Trocadoras de ficha das lojas no Blynk. Funciona com login ou com a chave
// da IA Central (X-API-Key), que entra como ADMIN.
const router = express.Router();

// Tela Blynk · Trocadoras (painel com tudo de uma vez)
router.get("/painel", autenticar, autorizarRole("ADMIN"), blynkController.painel);
router.get("/dispositivos", autenticar, blynkController.listarDispositivos);
router.get("/lojas/:lojaId/resumo", autenticar, blynkController.resumoLoja);
router.get(
  "/lojas/:lojaId/pinos",
  autenticar,
  autorizarRole("ADMIN"),
  blynkController.pinosLoja,
);
router.put(
  "/lojas/:lojaId/trocadora",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  blynkController.vincularTrocadora,
);
router.get(
  "/lojas/:lojaId/ultimas-vendas",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  blynkController.ultimasVendas,
);
router.post(
  "/lojas/:lojaId/reiniciar",
  autenticar,
  autorizarRole("ADMIN"),
  blynkController.reiniciar,
);
router.get(
  "/lojas/:lojaId/reinicio",
  autenticar,
  autorizarRole("ADMIN"),
  blynkController.statusReinicio,
);
router.post(
  "/lojas/:lojaId/liberar-fichas",
  autenticar,
  autorizarRole("ADMIN"),
  blynkController.liberarFichas,
);

export default router;
