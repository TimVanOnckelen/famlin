-- CreateTable
CREATE TABLE "ThemeCatalog" (
    "id" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "repo" TEXT NOT NULL,
    "token" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "latestRelease" TEXT,
    "themes" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ThemeCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstalledTheme" (
    "id" TEXT NOT NULL,
    "catalogId" TEXT,
    "version" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "manifest" JSONB NOT NULL,
    "package" JSONB NOT NULL,
    "availableVersion" TEXT,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstalledTheme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ThemeCatalog_owner_repo_key" ON "ThemeCatalog"("owner", "repo");

-- CreateIndex
CREATE INDEX "InstalledTheme_catalogId_idx" ON "InstalledTheme"("catalogId");

-- AddForeignKey
ALTER TABLE "InstalledTheme" ADD CONSTRAINT "InstalledTheme_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "ThemeCatalog"("id") ON DELETE SET NULL ON UPDATE CASCADE;
