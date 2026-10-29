import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { MessagingModule } from "../messaging/messaging.module";
import { NotesService } from "./notes.service";
import { NotesController, RemindersController, TasksController } from "./organizer.controller";
import { ReminderScheduler } from "./reminder.scheduler";
import { RemindersService } from "./reminders.service";
import { TasksService } from "./tasks.service";

@Module({
  imports: [AuthModule, MessagingModule],
  controllers: [NotesController, TasksController, RemindersController],
  providers: [NotesService, TasksService, RemindersService, ReminderScheduler],
  exports: [NotesService, TasksService, RemindersService],
})
export class OrganizerModule {}
