-- AlterTable
ALTER TABLE "Room" ADD COLUMN "resultsAt" DATETIME;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "avatar" BLOB;

-- CreateTable
CREATE TABLE "CasualResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "players" INTEGER NOT NULL,
    "bots" INTEGER NOT NULL,
    "abandoned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CasualResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CasualResult_userId_createdAt_idx" ON "CasualResult"("userId", "createdAt");
