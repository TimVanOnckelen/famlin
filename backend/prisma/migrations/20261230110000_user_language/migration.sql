-- The language a member reads notifications in (push, email, ntfy and the
-- in-app list). NULL = the server's defaultLanguage, which is what every
-- existing member keeps until one of their apps reports a language.
ALTER TABLE "User" ADD COLUMN "language" TEXT;
