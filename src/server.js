import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import compression from "compression";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { sequelize } from "./database/connection.js";
import routes from "./routes/index.js";
import { iniciarMonitorMachinePay } from "./jobs/machinePayMonitor.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;
const dataRetentionEnabled = process.env.DATA_RETENTION_ENABLED === "true";

// Middlewares
app.use(
  helmet({
    contentSecurityPolicy: false, // Permitir recursos inline para a página de relatório
  }),
);

// Configurar CORS para aceitar localhost e produção
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:5174",
  "https://agarramaisop.selfmachine.com.br",
  "https://grupogk.selfmachine.com.br",
  process.env.FRONTEND_URL,
].filter(Boolean); // Remove undefined se FRONTEND_URL não estiver definida

app.use(
  cors({
    origin: function (origin, callback) {
      // Permitir requisições sem origin (como mobile apps, Postman, curl)
      if (!origin) return callback(null, true);

      // Se estiver na lista de origens permitidas ou for "*"
      if (allowedOrigins.includes(origin) || allowedOrigins.includes("*")) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Link-Token"],
  }),
);
// Gzip nas respostas JSON (listas de movimentações, máquinas etc. ficam
// bem menores na rede).
app.use(compression());
app.use(morgan("dev"));
app.use(express.json({ limit: "12mb" }));
app.use(express.urlencoded({ extended: true }));

// Servir arquivos estáticos da pasta public
app.use("/public", express.static(path.join(__dirname, "..", "public")));

// Root route
app.get("/", (req, res) => {
  res.json({
    message: "Agarra Mais API",
    version: "1.0.0",
    status: "online",
    endpoints: {
      health: "/health",
      auth: "/api/auth",
      usuarios: "/api/usuarios",
      lojas: "/api/lojas",
      maquinas: "/api/maquinas",
      produtos: "/api/produtos",
      movimentacoes: "/api/movimentacoes",
      relatorios: "/api/relatorios",
    },
  });
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString() });
});

// Debug endpoint - remover em produção
app.get("/debug/admin", async (req, res) => {
  const { Usuario } = await import("./models/index.js");
  const admin = await Usuario.findOne({
    where: { email: process.env.ADMIN_EMAIL || "admin@agarramais.com" },
  });
  res.json({
    adminExists: !!admin,
    email: admin?.email,
    role: admin?.role,
    ativo: admin?.ativo,
  });
});

// Routes
app.use("/api", routes);

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: {
      message: err.message || "Erro interno do servidor",
      status: err.status || 500,
    },
  });
});

// Database connection and server start
const startServer = async () => {
  try {
    await sequelize.authenticate();
    console.log("✅ Conexão com PostgreSQL estabelecida com sucesso!");

    // Sync database - cria novas tabelas/colunas mas não altera existentes
    // Para evitar erros de sintaxe SQL ao adicionar constraints
    await sequelize.sync();
    console.log("✅ Database sincronizado!");

    // Leitores liberados para o SUPORTE: coluna "sistema" (Machine Pay ou
    // CompactPay) e índice único por usuário + sistema + ID.
    await sequelize.query(`
      ALTER TABLE "usuario_machine_pay"
        ADD COLUMN IF NOT EXISTS "sistema" VARCHAR(20) NOT NULL DEFAULT 'MACHINE_PAY';
      ALTER TABLE "usuario_machine_pay"
        ADD COLUMN IF NOT EXISTS "favorito" BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE "usuario_machine_pay"
        ADD COLUMN IF NOT EXISTS "origem" VARCHAR(10) NOT NULL DEFAULT 'AVULSO';
      -- Liberações cujo ID é (ou foi) de uma máquina da Agarramais.
      UPDATE "usuario_machine_pay" p SET "origem" = 'MAQUINA'
      WHERE p."origem" = 'AVULSO' AND EXISTS (
        SELECT 1 FROM "maquinas" m
        WHERE (p."sistema" = 'MACHINE_PAY' AND TRIM(m."machine_pay_pos_id") = p."pos_id")
           OR (p."sistema" = 'COMPACT_PAY' AND TRIM(m."compact_pay_id") = p."pos_id")
      );
      DROP INDEX IF EXISTS "usuario_machine_pay_usuario_id_pos_id";
      CREATE UNIQUE INDEX IF NOT EXISTS "usuario_machine_pay_usuario_sistema_pos"
        ON "usuario_machine_pay" ("usuario_id", "sistema", "pos_id");
    `);

    const queryInterface = sequelize.getQueryInterface();
    const colunasMaquinas = await queryInterface.describeTable("maquinas");
    if (!colunasMaquinas.machine_pay_pos_id) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "machine_pay_pos_id", {
        type: DataTypes.STRING(50),
        allowNull: true,
        unique: true,
      });
      console.log("✅ Coluna Machine Pay adicionada às máquinas!");
    }

    if (!colunasMaquinas.compact_pay_id) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "compact_pay_id", {
        type: DataTypes.STRING(50),
        allowNull: true,
        unique: true,
      });
      console.log("✅ Coluna CompactPay adicionada às máquinas!");
    }

    const colunasLojas = await queryInterface.describeTable("lojas");
    if (!colunasLojas.teste) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("lojas", "teste", {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
      console.log("✅ Coluna de loja de teste adicionada às lojas!");
    }
    if (!colunasLojas.blynk_device_id) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("lojas", "blynk_device_id", {
        type: DataTypes.STRING(30),
        allowNull: true,
      });
      console.log("✅ Coluna da trocadora Blynk adicionada às lojas!");
    }

    // Criar admin padrão se não existir
    if (!colunasMaquinas.jogadas_boas_por_pelucia) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "jogadas_boas_por_pelucia", {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: true,
        comment: "Quantidade ideal de jogadas para sair uma pelÃºcia",
      });
      console.log(
        "âœ… Coluna de jogadas boas por pelÃºcia adicionada Ã s mÃ¡quinas!",
      );
    }

    if (!colunasMaquinas.machine_pay_usr_id) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "machine_pay_usr_id", {
        type: DataTypes.STRING(50),
        allowNull: true,
      });
      console.log("✅ Coluna Machine Pay Usr ID adicionada às máquinas!");
    }

    if (!colunasMaquinas.desconto_automatico_machine_pay) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "maquinas",
        "desconto_automatico_machine_pay",
        {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
      );
      console.log(
        "✅ Coluna desconto_automatico_machine_pay adicionada às máquinas!",
      );
    }

    if (!colunasMaquinas.valor_desconto_machine_pay) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "maquinas",
        "valor_desconto_machine_pay",
        {
          type: DataTypes.DECIMAL(10, 2),
          allowNull: true,
        },
      );
      console.log(
        "✅ Coluna valor_desconto_machine_pay adicionada às máquinas!",
      );
    }

    if (!colunasMaquinas.fonte_desconto_automatico) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "maquinas",
        "fonte_desconto_automatico",
        {
          type: DataTypes.STRING(20),
          allowNull: false,
          defaultValue: "machinePay",
        },
      );
      // Máquinas que só têm ID da CompactPay já descontavam por ela.
      await sequelize.query(
        `UPDATE maquinas SET fonte_desconto_automatico = 'compactPay'
         WHERE (machine_pay_pos_id IS NULL OR TRIM(machine_pay_pos_id) = '')
           AND compact_pay_id IS NOT NULL AND TRIM(compact_pay_id) <> ''`,
      );
      console.log(
        "✅ Coluna fonte_desconto_automatico adicionada às máquinas!",
      );
    }

    // Registros antigos com "ambos" (opção removida) passam a usar um único
    // sistema: CompactPay quando não há POS ID da Machine Pay, senão Machine Pay.
    await sequelize.query(
      `UPDATE maquinas SET fonte_desconto_automatico = CASE
         WHEN (machine_pay_pos_id IS NULL OR TRIM(machine_pay_pos_id) = '')
           AND compact_pay_id IS NOT NULL AND TRIM(compact_pay_id) <> ''
         THEN 'compactPay' ELSE 'machinePay' END
       WHERE fonte_desconto_automatico NOT IN ('machinePay', 'compactPay')`,
    );

    for (const coluna of [
      "conferir_fichas_compact_pay",
      "conferir_saida_compact_pay",
    ]) {
      if (!colunasMaquinas[coluna]) {
        const { DataTypes } = await import("sequelize");
        await queryInterface.addColumn("maquinas", coluna, {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        });
        console.log(`✅ Coluna ${coluna} adicionada às máquinas!`);
      }
    }

    if (!colunasMaquinas.recebimento_a_parte_machine_pay) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "maquinas",
        "recebimento_a_parte_machine_pay",
        {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
      );
      console.log(
        "✅ Coluna recebimento_a_parte_machine_pay adicionada às máquinas!",
      );
    }

    if (!colunasMaquinas.sem_ficha) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "sem_ficha", {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
      console.log("✅ Coluna sem_ficha adicionada às máquinas!");
    }

    if (!colunasMaquinas.geradora_dinheiro) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "geradora_dinheiro", {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
      console.log("✅ Coluna geradora_dinheiro adicionada às máquinas!");

      // Marca as máquinas que já apareciam no Registrar Dinheiro pela regra
      // antiga (nome TAKEBALL, nome com "poltrona" ou loja do aeroporto)
      const { Op } = await import("sequelize");
      const { Maquina, Loja } = await import("./models/index.js");
      const lojasAeroporto = await Loja.findAll({
        where: { nome: { [Op.iLike]: "%aeroporto%" } },
        attributes: ["id"],
      });
      const [qtdMarcadas] = await Maquina.update(
        { geradoraDinheiro: true },
        {
          where: {
            [Op.or]: [
              { nome: { [Op.iLike]: "%takeball" } },
              { nome: { [Op.iLike]: "%poltrona%" } },
              { lojaId: lojasAeroporto.map((l) => l.id) },
            ],
          },
        },
      );
      console.log(
        `✅ ${qtdMarcadas} máquina(s) marcadas como geradoras de dinheiro!`,
      );
    }

    // Registro de dinheiro: quem registrou e quem alterou por último
    // (os registros antigos ficam sem autor: isso nunca foi gravado).
    await sequelize.query(`
      ALTER TABLE registro_dinheiro
        ADD COLUMN IF NOT EXISTS usuario_id UUID,
        ADD COLUMN IF NOT EXISTS alterado_por_id UUID;
    `);

    await sequelize.query(`
      ALTER TYPE "enum_usuarios_role" ADD VALUE IF NOT EXISTS 'MACHINEPAY';
    `);

    // FUNCIONARIO virou OPERADOR: renomeia o valor do enum (os usuários
    // existentes passam a ser OPERADOR sem precisar de UPDATE).
    await sequelize.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'enum_usuarios_role' AND e.enumlabel = 'FUNCIONARIO'
        ) AND NOT EXISTS (
          SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'enum_usuarios_role' AND e.enumlabel = 'OPERADOR'
        ) THEN
          ALTER TYPE "enum_usuarios_role" RENAME VALUE 'FUNCIONARIO' TO 'OPERADOR';
        END IF;
      END $$;
    `);
    for (const cargo of ["OPERADOR", "OPERADOR_CHEFE", "SUPORTE", "FINANCEIRO"]) {
      await sequelize.query(
        `ALTER TYPE "enum_usuarios_role" ADD VALUE IF NOT EXISTS '${cargo}';`,
      );
    }
    // Caso raro: banco que já tinha os dois valores.
    await sequelize.query(`
      UPDATE "usuarios" SET "role" = 'OPERADOR' WHERE "role"::text = 'FUNCIONARIO';
    `);
    await sequelize.query(`
      ALTER TABLE "usuarios" ALTER COLUMN "role" SET DEFAULT 'OPERADOR';
    `);

    // Ponto: perfil GIRAKIDS (só bate ponto) e a jornada no cadastro do usuário
    await sequelize.query(`
      ALTER TYPE "enum_usuarios_role" ADD VALUE IF NOT EXISTS 'GIRAKIDS';
    `);
    await sequelize.query(`
      ALTER TABLE "usuarios"
        ADD COLUMN IF NOT EXISTS "jornada_diaria_minutos" INTEGER NOT NULL DEFAULT 480,
        ADD COLUMN IF NOT EXISTS "almoco_minutos" INTEGER NOT NULL DEFAULT 60,
        ADD COLUMN IF NOT EXISTS "dias_trabalho" JSONB NOT NULL DEFAULT '[1,2,3,4,5,6]'::jsonb,
        ADD COLUMN IF NOT EXISTS "horario_entrada" VARCHAR(5),
        ADD COLUMN IF NOT EXISTS "horario_saida" VARCHAR(5),
        ADD COLUMN IF NOT EXISTS "regras_ponto" JSONB,
        ADD COLUMN IF NOT EXISTS "valores_ponto" JSONB,
        ADD COLUMN IF NOT EXISTS "salario" NUMERIC(10,2),
        ADD COLUMN IF NOT EXISTS "bate_ponto" BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "ponto_desde" DATE,
        ADD COLUMN IF NOT EXISTS "data_admissao" DATE;
    `);
    // Férias: recesso da empresa (férias coletivas) agrupa os lançamentos
    await sequelize.query(`
      ALTER TABLE IF EXISTS "ferias_ponto"
        ADD COLUMN IF NOT EXISTS "recesso_id" UUID;
    `);

    await sequelize.query(`
      ALTER TYPE "enum_movimentacoes_veiculos_tipo" ADD VALUE IF NOT EXISTS 'abastecimento';
    `);

    // A coluna "tipo" em produção é validada por uma CHECK constraint
    // (não pelo tipo enum acima), então ela também precisa ser atualizada
    // para aceitar o valor 'abastecimento'.
    await sequelize.query(`
      ALTER TABLE "movimentacoes_veiculos"
        DROP CONSTRAINT IF EXISTS "movimentacoes_veiculos_tipo_check";
      ALTER TABLE "movimentacoes_veiculos"
        ADD CONSTRAINT "movimentacoes_veiculos_tipo_check"
        CHECK (tipo IN ('retirada', 'devolucao', 'abastecimento'));
    `);

    const colunasManutencoes =
      await queryInterface.describeTable("manutencoes");
    if (!colunasManutencoes.origem) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "origem", {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "MANUAL",
      });
      console.log("✅ Coluna origem adicionada às manutenções!");
    }
    if (!colunasManutencoes.maquinaId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "maquinaId", {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: "maquinas", key: "id" },
      });
      console.log("✅ Coluna maquinaId adicionada às manutenções!");
    }
    if (!colunasManutencoes.movimentacaoId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "movimentacaoId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      console.log("✅ Coluna movimentacaoId adicionada às manutenções!");
    }
    if (!colunasManutencoes.prioridade) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "prioridade", {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "MEDIA",
      });
      console.log("✅ Coluna prioridade adicionada às manutenções!");
    }
    if (!colunasManutencoes.prazo) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "prazo", {
        type: DataTypes.DATEONLY,
        allowNull: true,
      });
      console.log("✅ Coluna prazo adicionada às manutenções!");
    }
    if (!colunasManutencoes.solucao) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("manutencoes", "solucao", {
        type: DataTypes.TEXT,
        allowNull: true,
      });
      console.log("✅ Coluna solucao adicionada às manutenções!");
    }

    const colunasMovimentacoes =
      await queryInterface.describeTable("movimentacoes");
    if (!colunasMovimentacoes.valor_ficha_unitario) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "movimentacoes",
        "valor_ficha_unitario",
        {
          type: DataTypes.DECIMAL(10, 2),
          allowNull: true,
        },
      );
      console.log(
        "✅ Coluna valor_ficha_unitario adicionada às movimentações!",
      );

      // Backfill: reconstrói o valor unitário da ficha que estava em vigor em
      // cada movimentação já existente, a partir do valorFaturado já salvo
      // (fichas * valorFicha da época + notas + pix). Isso garante que meses
      // antigos continuem "congelados" no valor da ficha de quando foram
      // registrados, mesmo que o valorFicha da máquina mude depois.
      await sequelize.query(`
        UPDATE movimentacoes m
        SET valor_ficha_unitario = CASE
          WHEN m.fichas > 0 THEN
            ROUND(
              (
                COALESCE(m."valorFaturado", 0)
                - COALESCE(m.quantidade_notas_entrada, 0)
                - COALESCE(m.valor_entrada_maquininha_pix, 0)
              ) / m.fichas
            , 2)
          ELSE maq."valorFicha"
        END
        FROM maquinas maq
        WHERE maq.id = m."maquinaId"
      `);
      console.log(
        "✅ Backfill histórico de valor_ficha_unitario concluído!",
      );
    }

    const colunasGastoVariavel = await queryInterface.describeTable(
      "GastoVariavel",
    );
    if (!colunasGastoVariavel.usuarioId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("GastoVariavel", "usuarioId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      console.log("✅ Coluna usuarioId adicionada a GastoVariavel!");
    }
    if (!colunasGastoVariavel.veiculoId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("GastoVariavel", "veiculoId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      console.log("✅ Coluna veiculoId adicionada a GastoVariavel!");
    }

    const colunasSuporteMovimentacoes = await queryInterface.describeTable(
      "suporte_movimentacoes",
    );
    if (!colunasSuporteMovimentacoes.categoria) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("suporte_movimentacoes", "categoria", {
        type: DataTypes.ENUM("VENDA", "TROCA", "COMPRA", "DEVOLUCAO"),
        allowNull: true,
      });
      console.log("✅ Coluna categoria adicionada a suporte_movimentacoes!");
    }

    const colunasPedidosNotasFiscais = await queryInterface.describeTable(
      "pedidos_notas_fiscais",
    );
    if (!colunasPedidosNotasFiscais.numeroCotacao) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn(
        "pedidos_notas_fiscais",
        "numeroCotacao",
        {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
      );
      console.log(
        "✅ Coluna numeroCotacao adicionada a pedidos_notas_fiscais!",
      );
    }

    const colunasCreditoRemoto = await queryInterface.describeTable(
      "credito_remoto_links",
    );
    if (!colunasCreditoRemoto.token_cifrado) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("credito_remoto_links", "token_cifrado", {
        type: DataTypes.TEXT,
        allowNull: true,
      });
    }
    if (!colunasCreditoRemoto.maquina_id) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("credito_remoto_links", "maquina_id", {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: "maquinas", key: "id" },
      });
    }

    if (!colunasCreditoRemoto.loja_ids) {
      await sequelize.query(
        "ALTER TABLE credito_remoto_links ADD COLUMN loja_ids UUID[]",
      );
    }
    if (!colunasCreditoRemoto.lote_id) {
      await sequelize.query(
        "ALTER TABLE credito_remoto_links ADD COLUMN lote_id UUID",
      );
    }

    // Barreira final do link de crédito remoto: o próprio Postgres recusa
    // qualquer gravação em que o valor usado passe do limite.
    await sequelize.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'check_credito_remoto_limite'
        ) THEN
          ALTER TABLE credito_remoto_links
            ADD CONSTRAINT check_credito_remoto_limite
            CHECK (usado_centavos >= 0 AND usado_centavos <= limite_centavos AND limite_centavos > 0);
        END IF;
      END $$;
    `);

    const { Usuario } = await import("./models/index.js");
    const adminEmail = process.env.ADMIN_EMAIL || "admin@agarramais.com";
    const adminExistente = await Usuario.findOne({
      where: { email: adminEmail },
    });

    if (!adminExistente) {
      const adminPassword = process.env.ADMIN_PASSWORD || "Admin@123";
      await Usuario.create({
        nome: "Administrador",
        email: adminEmail,
        senha: adminPassword,
        role: "ADMIN",
        telefone: "(11) 99999-9999",
        ativo: true,
      });
      console.log("✅ Usuário admin criado:", adminEmail);
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`🚀 Servidor rodando na porta ${PORT}`);
      console.log(`📍 http://localhost:${PORT}`);
      console.log(`🏥 Health check: http://localhost:${PORT}/health`);

      iniciarMonitorMachinePay();

      // Agendar limpeza automática de dados antigos apenas quando explicitamente habilitada
      if (process.env.NODE_ENV === "production" && dataRetentionEnabled) {
        iniciarLimpezaAutomatica();
      } else {
        console.log("⏸️ Limpeza automática de dados antigos desativada");
      }
    });
  } catch (error) {
    console.error("❌ Erro ao conectar com o banco de dados:", error);
    process.exit(1);
  }
};

// Função para executar limpeza automática diariamente
const iniciarLimpezaAutomatica = async () => {
  const { limparDadosAntigos } = await import("./utils/dataRetention.js");

  const executarLimpeza = async () => {
    const agora = new Date();
    const horas = agora.getHours();

    // Executar apenas às 3h da manhã
    if (horas === 3) {
      console.log("🗑️  Executando limpeza automática de dados antigos...");
      try {
        await limparDadosAntigos();
      } catch (error) {
        console.error("❌ Erro na limpeza automática:", error);
      }
    }
  };

  // Executar a cada 1 hora para verificar se é 3h da manhã
  setInterval(executarLimpeza, 60 * 60 * 1000); // 1 hora em ms

  // Blynk: grava o dia de cada trocadora a cada 20 min (faturamento por dia
  // na tela Blynk). Só com BLYNK_EMAIL/BLYNK_PASSWORD e fora do simulado.
  const lerTrocadorasBlynk = () =>
    import("./controllers/blynkController.js")
      .then(({ registrarLeiturasBlynk }) => registrarLeiturasBlynk())
      .catch((e) => console.error("[Blynk] leitura automática:", e.message));
  setInterval(lerTrocadorasBlynk, 20 * 60 * 1000).unref();
  setTimeout(lerTrocadorasBlynk, 60 * 1000).unref();
  console.log("⏰ Limpeza automática agendada para 3h da manhã (diariamente)");
};

startServer();

export default app;
