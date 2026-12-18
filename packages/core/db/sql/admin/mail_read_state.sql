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
