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
