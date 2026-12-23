# Telegram Projects for BB

This fork of [VKirill/Telegram Projects](https://github.com/VKirill/bb-plugin-telegram-projects) adds grouped forwarding with attachments and a destination picker.

Для новой установки этой версии в BB используй `bb plugin install git:https://github.com/henzel/bb-plugin-telegram-projects.git@semver:^0.12.2`. При смене источника сначала сохрани данные и настройки бота. Удаление плагина стирает привязки и токен.

Telegram Projects connects BB projects and conversations to a private Telegram bot. It creates a topic for each project, sends configured agent and Lane Pilot task events, and lets the owner continue BB threads with text or voice.

## Quick start

1. Install the plugin in BB and open **Telegram** in the sidebar.
2. Create a Telegram bot with @BotFather, enable threaded topics, and enter its token in the plugin's **Connection** tab (or use Env Catalog).
3. Enable project sync in **General**, pair the Telegram owner using the displayed link or `/start <code>`, then choose **Create topics**.
4. Open a project topic and use `/menu` to start or connect a BB conversation.

See [Usage](docs/usage.md) for the Telegram interaction guide, [Overview](docs/overview.md) for capabilities, and [Deployment](docs/deployment.md) for setup requirements.

## Пересылка в личном чате с ботом

Перешли сообщения вместе со скриншотами или файлами. Даже если Telegram открыл New Thread, дождись одной карточки «Куда отправить?». Проверь количество сообщений и вложений, при желании допиши поручение. Нажми кнопку нужного чата или выбери проект для нового. После выбора чата ответы и продолжение разговора будут в текущей теме, даже если ты удалил прежнюю. Повторно отправлять сообщения не нужно.

Пока подборка не отправлена, `/menu` возвращает выбор и `/cancel` отменяет пересылку. [Подробности и ограничения](docs/usage.md#forwarding).

## Documentation

- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [Gotchas](docs/gotchas.md)
- [Research notes](docs/research.md)
- [Roadmap](docs/roadmap.md)
