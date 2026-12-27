#ifndef WEB_H
#define WEB_H

#include "UI.h"

void web_ui_setmethods(UI_methods **methodsp);

/* Choose which of an OS's icons the next draw or cursor change uses. */
void web_use_icon(int icon);

#endif
