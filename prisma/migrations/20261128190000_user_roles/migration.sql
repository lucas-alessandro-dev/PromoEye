-- Papéis no painel (ADMIN, VIP e USER) e itens com dono.
-- Só acrescenta: nenhuma coluna existente muda e o coletor segue igual.
-- Itens que já existem ficam sem dono (ownerId NULL) = itens da PromoEye,
-- a amostra que a vitrine continua mostrando.

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'VIP', 'USER');

-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN     "accessUntil" TIMESTAMP(3),
ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "itemLimit" INTEGER,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'USER';

-- Quem já tinha conta é a PromoEye: continua com acesso total.
UPDATE "AdminUser" SET "role" = 'ADMIN';

-- AlterTable
ALTER TABLE "WatchItem" ADD COLUMN     "ownerId" TEXT;

-- CreateIndex
CREATE INDEX "WatchItem_ownerId_idx" ON "WatchItem"("ownerId");

-- AddForeignKey
ALTER TABLE "WatchItem" ADD CONSTRAINT "WatchItem_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
