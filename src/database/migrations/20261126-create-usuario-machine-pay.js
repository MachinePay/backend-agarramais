// Leitores Machine Pay liberados para cada usuário SUPORTE. O servidor também
// cria a tabela sozinho (sequelize.sync); esta migração é para rodar
// manualmente se precisar.
export async function up(queryInterface, Sequelize) {
  await queryInterface.createTable("usuario_machine_pay", {
    id: {
      type: Sequelize.UUID,
      defaultValue: Sequelize.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    usuario_id: {
      type: Sequelize.UUID,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
    },
    pos_id: { type: Sequelize.STRING(50), allowNull: false },
    nome: { type: Sequelize.STRING(255), allowNull: true },
    usr_id: { type: Sequelize.STRING(50), allowNull: true },
    createdAt: { allowNull: false, type: Sequelize.DATE },
    updatedAt: { allowNull: false, type: Sequelize.DATE },
  });
  await queryInterface.addIndex("usuario_machine_pay", ["usuario_id", "pos_id"], {
    unique: true,
  });
}

export async function down(queryInterface) {
  await queryInterface.dropTable("usuario_machine_pay");
}
