CREATE TABLE "mail_read_message" (
	"account_id" bigint NOT NULL,
	"folder" text NOT NULL,
	"uid" bigint NOT NULL,
	"message_key" text NOT NULL,
	"payload" text NOT NULL,
	CONSTRAINT "mail_read_message_account_id_folder_uid_pk" PRIMARY KEY("account_id","folder","uid"),
	CONSTRAINT "mail_read_message_folder" CHECK ("mail_read_message"."folder" IN ('inbox', 'sent')),
	CONSTRAINT "mail_read_message_uid" CHECK ("mail_read_message"."uid" BETWEEN 1 AND 4294967295 AND "mail_read_message"."uid" = CAST("mail_read_message"."uid" AS BIGINT)),
	CONSTRAINT "mail_read_message_safe_account_id" CHECK ("mail_read_message"."account_id" BETWEEN -9007199254740991 AND 9007199254740991),
	CONSTRAINT "mail_read_message_safe_uid" CHECK ("mail_read_message"."uid" BETWEEN -9007199254740991 AND 9007199254740991)
);

CREATE TABLE "mail_read_state" (
	"account_id" bigint NOT NULL,
	"folder" text NOT NULL,
	"version" bigint NOT NULL,
	"payload" text NOT NULL,
	CONSTRAINT "mail_read_state_account_id_folder_pk" PRIMARY KEY("account_id","folder"),
	CONSTRAINT "mail_read_state_folder" CHECK ("mail_read_state"."folder" IN ('inbox', 'sent')),
	CONSTRAINT "mail_read_state_version" CHECK ("mail_read_state"."version" >= 1),
	CONSTRAINT "mail_read_state_safe_account_id" CHECK ("mail_read_state"."account_id" BETWEEN -9007199254740991 AND 9007199254740991),
	CONSTRAINT "mail_read_state_safe_version" CHECK ("mail_read_state"."version" BETWEEN -9007199254740991 AND 9007199254740991)
);

ALTER TABLE "mail_read_message" ADD CONSTRAINT "mail_read_message_account_id_mail_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "mail_account"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "mail_read_state" ADD CONSTRAINT "mail_read_state_account_id_mail_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "mail_account"("id") ON DELETE cascade ON UPDATE no action;

CREATE UNIQUE INDEX "mail_read_message_key" ON "mail_read_message" USING btree ("account_id","folder","message_key");
