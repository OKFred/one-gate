CREATE TABLE IF NOT EXISTS `mail_read_state` (
	`account_id` integer NOT NULL,
	`folder` text NOT NULL,
	`version` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`account_id`, `folder`),
	FOREIGN KEY (`account_id`) REFERENCES `mail_account`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mail_read_state_folder" CHECK("mail_read_state"."folder" IN ('inbox', 'sent')),
	CONSTRAINT "mail_read_state_version" CHECK("mail_read_state"."version" >= 1)
);

CREATE TABLE IF NOT EXISTS `mail_read_message` (
	`account_id` integer NOT NULL,
	`folder` text NOT NULL,
	`uid` integer NOT NULL,
	`message_key` text NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`account_id`, `folder`, `uid`),
	FOREIGN KEY (`account_id`) REFERENCES `mail_account`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mail_read_message_folder" CHECK("mail_read_message"."folder" IN ('inbox', 'sent')),
	CONSTRAINT "mail_read_message_uid" CHECK("mail_read_message"."uid" BETWEEN 1 AND 4294967295 AND "mail_read_message"."uid" = CAST("mail_read_message"."uid" AS BIGINT))
);

CREATE UNIQUE INDEX IF NOT EXISTS `mail_read_message_key` ON `mail_read_message` (`account_id`,`folder`,`message_key`);

-- Generated from the mail read state model.
SELECT json(CASE WHEN EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_read_state' AND sql='CREATE TABLE `mail_read_state` (
	`account_id` integer NOT NULL,
	`folder` text NOT NULL,
	`version` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`account_id`, `folder`),
	FOREIGN KEY (`account_id`) REFERENCES `mail_account`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mail_read_state_folder" CHECK("mail_read_state"."folder" IN (''inbox'', ''sent'')),
	CONSTRAINT "mail_read_state_version" CHECK("mail_read_state"."version" >= 1)
)')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_read_message' AND sql='CREATE TABLE `mail_read_message` (
	`account_id` integer NOT NULL,
	`folder` text NOT NULL,
	`uid` integer NOT NULL,
	`message_key` text NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`account_id`, `folder`, `uid`),
	FOREIGN KEY (`account_id`) REFERENCES `mail_account`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mail_read_message_folder" CHECK("mail_read_message"."folder" IN (''inbox'', ''sent'')),
	CONSTRAINT "mail_read_message_uid" CHECK("mail_read_message"."uid" BETWEEN 1 AND 4294967295 AND "mail_read_message"."uid" = CAST("mail_read_message"."uid" AS BIGINT))
)')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='index' AND name='mail_read_message_key' AND sql='CREATE UNIQUE INDEX `mail_read_message_key` ON `mail_read_message` (`account_id`,`folder`,`message_key`)')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_account')
  AND (SELECT count(*) FROM sqlite_master WHERE tbl_name IN ('mail_read_state','mail_read_message') AND type IN ('index','trigger') AND sql IS NOT NULL)=1
  AND NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check('mail_read_state'))
  AND NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check('mail_read_message'))
  THEN '{}' ELSE 'invalid mail read state schema' END) AS mail_read_state_contract;
