import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import {
  noteCreateSchema,
  noteListQuerySchema,
  noteUpdateSchema,
  reminderCreateSchema,
  reminderListQuerySchema,
  reminderUpdateSchema,
  taskCreateSchema,
  taskListQuerySchema,
  taskUpdateSchema,
  type AuthUser,
} from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { NotesService } from "./notes.service";
import { RemindersService } from "./reminders.service";
import { TasksService } from "./tasks.service";

@Controller("notes")
@UseGuards(SessionGuard)
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.notes.list(u.id, parseOrThrow(noteListQuerySchema, q));
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.notes.create(u.id, parseOrThrow(noteCreateSchema, body));
  }

  @Get(":id")
  get(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.notes.get(u.id, id);
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.notes.update(u.id, id, parseOrThrow(noteUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.notes.remove(u.id, id);
  }
}

@Controller("tasks")
@UseGuards(SessionGuard)
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.tasks.list(u.id, parseOrThrow(taskListQuerySchema, q));
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.tasks.create(u.id, parseOrThrow(taskCreateSchema, body));
  }

  @Get(":id")
  get(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.tasks.get(u.id, id);
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.tasks.update(u.id, id, parseOrThrow(taskUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.tasks.remove(u.id, id);
  }
}

@Controller("reminders")
@UseGuards(SessionGuard)
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.reminders.list(u.id, parseOrThrow(reminderListQuerySchema, q));
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.reminders.create(u.id, parseOrThrow(reminderCreateSchema, body));
  }

  @Get("inbox")
  inbox(@CurrentUser() u: AuthUser) {
    return this.reminders.inbox(u.id);
  }

  @Post("inbox/:id/dismiss")
  @HttpCode(204)
  async dismiss(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.reminders.dismiss(u.id, id);
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.reminders.update(u.id, id, parseOrThrow(reminderUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async cancel(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.reminders.cancel(u.id, id);
  }
}
