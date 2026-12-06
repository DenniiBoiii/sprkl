-- Wellbeing controls: quiet mode, daily screen-time budget, hidden words.
ALTER TABLE "User" ADD COLUMN "quietModeUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "dailyScreenTimeMinutes" INTEGER;
ALTER TABLE "User" ADD COLUMN "hiddenWords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
