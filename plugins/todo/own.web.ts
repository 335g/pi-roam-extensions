// The plugin's page-side names (`g335g.todo`): the session side entry's token. Browser only.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
export const todoWeb = plugin("g335g.todo");

/** The Tasks side entry of a session's area (`g335g.todo.pane`): the tasks visible in the session, as glyphs and titles. */
export const TasksPane = todoWeb.sidePart<undefined>("pane");
