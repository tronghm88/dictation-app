-- Spec 010 FR-031: daily totals of home page visits, for all learners together.
CREATE TABLE "home_daily_totals" (
    "date" DATE NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "led_to_exercise" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "home_daily_totals_pkey" PRIMARY KEY ("date"),
    CONSTRAINT "home_daily_totals_not_negative" CHECK ("visits" >= 0 AND "led_to_exercise" >= 0)
);
