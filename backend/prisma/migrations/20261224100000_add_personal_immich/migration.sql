-- Members' own Immich accounts (issue #660).
-- CreateTable
CREATE TABLE "UserImmichConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "serverUrl" TEXT NOT NULL,
    "immichUserId" TEXT NOT NULL,
    "immichName" TEXT NOT NULL,
    "immichEmail" TEXT NOT NULL,
    "encryptedApiKey" TEXT,
    "keyPreview" TEXT NOT NULL,
    "lastError" TEXT,
    "disconnectMode" TEXT,
    "disconnectStatus" TEXT,
    "disconnectSkip" BOOLEAN NOT NULL DEFAULT false,
    "disconnectClaimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserImmichConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadSource" (
    "assetKey" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'immich',
    "ownerId" TEXT NOT NULL,
    "immichUserId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "keptAt" TIMESTAMP(3),
    "keepError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadSource_pkey" PRIMARY KEY ("assetKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserImmichConnection_userId_key" ON "UserImmichConnection"("userId");

-- CreateIndex
CREATE INDEX "UserImmichConnection_disconnectStatus_idx" ON "UserImmichConnection"("disconnectStatus");

-- CreateIndex
CREATE INDEX "UploadSource_ownerId_immichUserId_idx" ON "UploadSource"("ownerId", "immichUserId");

-- AddForeignKey
ALTER TABLE "UserImmichConnection" ADD CONSTRAINT "UserImmichConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadSource" ADD CONSTRAINT "UploadSource_assetKey_fkey" FOREIGN KEY ("assetKey") REFERENCES "Upload"("assetKey") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadSource" ADD CONSTRAINT "UploadSource_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

