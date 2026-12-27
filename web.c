/*
 * Browser front end, built with Emscripten (see web/build.sh).
 *
 * Like gtk.c and x11.c, this file implements the UI_methods table.  Each
 * method is a thin wrapper around the JavaScript object "XBillPage", defined
 * in web/page.js, which owns the canvas, menus and dialogs.
 */
#include <stdlib.h>
#include <string.h>

#include <emscripten.h>

#include "types.h"
#include "util.h"

#include "Game.h"
#include "Scorelist.h"
#include "UI.h"
#include "web.h"

#define TEXTLEN 64

struct MCursor {
	const char *name;
	int masked;
};

struct Picture {
	const char *name;
	int width, height;
};

static Picture *logo_pict, *icon_pict, *about_pict;
static char *dialog_text[DIALOG_MAX + 1];	/* set by update_dialog */
static int timer;
static int dialog_open;

/*
 * C -> JavaScript
 */

EM_JS_DEPS(xbill, "$UTF8ToString,$stringToUTF8,$FS");

EM_JS(void, js_set_cursor, (const char *name, int masked), {
	XBillPage.setCursor(UTF8ToString(name), masked);
});

EM_JS(int, js_picture_width, (const char *name), {
	return XBillPage.picture(UTF8ToString(name)).w;
});

EM_JS(int, js_picture_height, (const char *name), {
	return XBillPage.picture(UTF8ToString(name)).h;
});

EM_JS(void, js_make_window, (int size), {
	XBillPage.makeWindow(size);
});

EM_JS(void, js_add_menu_item, (const char *menu, int dialog, const char *label), {
	XBillPage.addMenuItem(UTF8ToString(menu), dialog, UTF8ToString(label));
});

EM_JS(void, js_set_menu_enabled, (int dialog, int enabled), {
	XBillPage.setMenuEnabled(dialog, !!enabled);
});

EM_JS(void, js_clear, (void), {
	XBillPage.clear();
});

EM_JS(void, js_refresh, (void), {
	XBillPage.refresh();
});

EM_JS(void, js_draw_image, (const char *name, int x, int y), {
	XBillPage.drawImage(UTF8ToString(name), x, y);
});

EM_JS(void, js_draw_line, (int x1, int y1, int x2, int y2), {
	XBillPage.drawLine(x1, y1, x2, y2);
});

EM_JS(void, js_draw_string, (const char *str, int x, int y), {
	XBillPage.drawString(UTF8ToString(str), x, y);
});

EM_JS(int, js_start_timer, (int ms), {
	return setInterval(() => Module._web_tick(), ms);
});

EM_JS(void, js_stop_timer, (int id), {
	clearInterval(id);
});

EM_JS(void, js_save_scores, (void), {
	XBillPage.saveScores(FS.readFile("/scores", { encoding: "utf8" }));
});

EM_JS(void, js_load_scores, (void), {
	const scores = XBillPage.savedScores();
	if (scores)
		FS.writeFile("/scores", scores);
});

EM_JS(void, js_shuffle_icons, (void), {
	shuffleIcons();
});

EM_JS(void, js_use_icon, (int icon), {
	XBillPage.iconIndex = icon;
});

EM_JS(void, js_quit, (void), {
	XBillPage.quit();
});

/*
 * The game expects popup_dialog to block until the user answers, which a web
 * page cannot do.  EM_ASYNC_JS (with -sASYNCIFY) suspends the C stack here
 * and resumes it when the promise resolves.  Returns 1 for OK, 0 for Cancel;
 * if buf is non-NULL the dialog has a text field and buf receives its value.
 */
EM_ASYNC_JS(int, js_dialog, (const char *text, const char *pict1,
			     const char *pict2, const char *button,
			     int hascancel, char *buf, int buflen), {
	const answer = await XBillPage.dialog({
		text: UTF8ToString(text),
		pictures: [pict1, pict2].filter(p => p).map(p => UTF8ToString(p)),
		button: UTF8ToString(button),
		cancel: !!hascancel,
		input: !!buf
	});
	if (buf)
		stringToUTF8(answer.value, buf, buflen);
	return answer.ok ? 1 : 0;
});

/*
 * JavaScript -> C.  Input is ignored while a dialog has the game suspended.
 */

EMSCRIPTEN_KEEPALIVE void
web_tick(void) {
	if (!dialog_open)
		Game_update();
}

EMSCRIPTEN_KEEPALIVE void
web_button_press(int x, int y) {
	if (!dialog_open)
		Game_button_press(x, y);
}

EMSCRIPTEN_KEEPALIVE void
web_button_release(int x, int y) {
	if (!dialog_open)
		Game_button_release(x, y);
}

EMSCRIPTEN_KEEPALIVE void
web_enter_window(void) {
	UI_resume_game();
}

EMSCRIPTEN_KEEPALIVE void
web_leave_window(void) {
	UI_pause_game();
}

EMSCRIPTEN_KEEPALIVE void
web_menu(int dialog) {
	if (!dialog_open)
		UI_popup_dialog(dialog);
}

/*
 * Cursors and pictures
 */

static void
web_set_cursor(MCursor *cursor) {
	js_set_cursor(cursor->name, cursor->masked);
}

static void
web_load_cursor(const char *name, int masked, MCursor **cursorp) {
	MCursor *cursor = xalloc(sizeof *cursor);
	cursor->name = strdup(name);
	cursor->masked = (masked == CURSOR_SEP_MASK);
	*cursorp = cursor;
}

static void
web_load_picture(const char *name, int trans, Picture **pictp) {
	Picture *pict = xalloc(sizeof *pict);

	UNUSED(trans);

	/* The caller may free name, so keep our own copy. */
	pict->name = strdup(name);
	pict->width = js_picture_width(name);
	pict->height = js_picture_height(name);
	*pictp = pict;
}

static void
web_set_icon(Picture *pict) {
	UNUSED(pict);		/* the page has its own favicon */
}

static int
web_picture_width(Picture *pict) {
	return pict->width;
}

static int
web_picture_height(Picture *pict) {
	return pict->height;
}

/*
 * Drawing
 */

static void
web_graphics_init(void) {
}

static void
web_clear_window(void) {
	js_clear();
}

static void
web_refresh_window(void) {
	js_refresh();
}

static void
web_draw_image(Picture *pict, int x, int y) {
	js_draw_image(pict->name, x, y);
}

static void
web_draw_line(int x1, int y1, int x2, int y2) {
	js_draw_line(x1, y1, x2, y2);
}

static void
web_draw_string(const char *str, int x, int y) {
	js_draw_string(str, x, y);
}

/*
 * Timer
 */

static void
web_start_timer(int ms) {
	if (timer == 0)
		timer = js_start_timer(ms);
}

static void
web_stop_timer(void) {
	if (timer != 0)
		js_stop_timer(timer);
	timer = 0;
}

static int
web_timer_active(void) {
	return (timer != 0);
}

/*
 * Dialogs
 */

static void
web_popup_dialog(int index) {
	const char *text = dialog_text[index];
	const char *pict1 = NULL, *pict2 = NULL, *button = "OK";
	char input[TEXTLEN] = "", *endp;
	int hascancel = 0, hasinput = 0, ok;

	if (text == NULL)
		text = UI_dialog_string(index);
	if (text == NULL)
		text = "";

	switch (index) {
	case DIALOG_NEWGAME:
	case DIALOG_QUITGAME:
		hascancel = 1;
		break;
	case DIALOG_PAUSEGAME:
		pict1 = icon_pict->name;
		button = "Continue";
		break;
	case DIALOG_WARPLEVEL:
		hascancel = 1;
		hasinput = 1;
		break;
	case DIALOG_ENTERNAME:
		hasinput = 1;
		break;
	case DIALOG_ABOUT:
		pict2 = about_pict->name;
		/* FALLTHROUGH */
	case DIALOG_STORY:
	case DIALOG_RULES:
		pict1 = logo_pict->name;
		break;
	case DIALOG_ENDGAME:
		button = "Nuts!";
		break;
	}

	if (index == DIALOG_SCORE)
		js_shuffle_icons();

	dialog_open = 1;
	ok = js_dialog(text, pict1, pict2, button, hascancel,
		       hasinput ? input : NULL, sizeof(input));
	dialog_open = 0;

	if (index == DIALOG_ENTERNAME) {
		Game_add_high_score(input[0] != 0 ? input : "Anonymous");
		/* A tab can close at any time, so don't wait for Game_quit. */
		Scorelist_write();
		js_save_scores();
		return;
	}
	if (!ok)
		return;
	if (index == DIALOG_NEWGAME) {
		js_shuffle_icons();
		Game_start(1);
	}
	else if (index == DIALOG_QUITGAME)
		js_quit();
	else if (index == DIALOG_WARPLEVEL) {
		int newlevel = strtol(input, &endp, 10);
		if (*endp == '\0')
			Game_warp_to_level(newlevel);
	}
}

static void
web_create_dialogs(Picture *logo, Picture *icon, Picture *about) {
	logo_pict = logo;
	icon_pict = icon;
	about_pict = about;
}

static void
web_update_dialog(int index, const char *str) {
	free(dialog_text[index]);
	dialog_text[index] = strdup(str);
}

static void
web_set_pausebutton(int active) {
	js_set_menu_enabled(DIALOG_PAUSEGAME, active);
}

/*
 * Startup
 */

static void
web_initialize(int *argc, char **argv) {
	UNUSED(argc);
	UNUSED(argv);

	/* Replace the bundled scores before Scorelist_read opens the file. */
	js_load_scores();
}

static void
web_make_main_window(int size) {
	static const int game[] = {DIALOG_NEWGAME, DIALOG_PAUSEGAME,
		DIALOG_WARPLEVEL, DIALOG_HIGHSCORE, DIALOG_QUITGAME};
	static const int info[] = {DIALOG_STORY, DIALOG_RULES, DIALOG_ABOUT};
	unsigned int i;

	js_make_window(size);
	for (i = 0; i < sizeof(game) / sizeof(game[0]); i++)
		js_add_menu_item("Game", game[i], UI_menu_string(game[i]));
	for (i = 0; i < sizeof(info) / sizeof(info[0]); i++)
		js_add_menu_item("Info", info[i], UI_menu_string(info[i]));
}

/*
 * The browser already runs an event loop.  Leave main() without shutting the
 * program down, so that the callbacks above can keep calling into it.
 */
static void
web_main_loop(void) {
	emscripten_exit_with_live_runtime();
}

static struct UI_methods web_methods = {
	web_set_cursor,
	web_load_cursor,
	web_load_picture,
	web_set_icon,
	web_picture_width,
	web_picture_height,
	web_graphics_init,
	web_clear_window,
	web_refresh_window,
	web_draw_image,
	web_draw_line,
	web_draw_string,
	web_start_timer,
	web_stop_timer,
	web_timer_active,
	web_popup_dialog,
	web_main_loop,
	web_initialize,
	web_make_main_window,
	web_create_dialogs,
	web_set_pausebutton,
	web_update_dialog,
};

void
web_use_icon(int icon) {
	js_use_icon(icon);
}

void
web_ui_setmethods(UI_methods **methodsp) {
	*methodsp = &web_methods;
}
