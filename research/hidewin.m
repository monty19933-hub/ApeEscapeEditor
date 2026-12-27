// Loaded only into the harness's own DuckStation copies (DYLD_INSERT_LIBRARIES, set by emu.py).
// Keeps the emulator out of the way while tests run: its windows stay behind the desktop picture and
// ignore the mouse, it never takes the keyboard focus, and it has no Dock icon. The windows stay opaque
// and "on screen" for the window server, so `screencapture -l <id>` still works.
// AE_EMU_SHOW=1 starts the emulator normally instead.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>

static IMP orig_order, orig_policy;

static void hide(NSWindow *w) {
    NSInteger behind = CGWindowLevelForKey(kCGDesktopWindowLevelKey) - 1;
    if (w.level != behind) w.level = behind;
    if (!w.ignoresMouseEvents) w.ignoresMouseEvents = YES;
    if (w.hasShadow) w.hasShadow = NO;
    NSWindowCollectionBehavior b = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorStationary | NSWindowCollectionBehaviorIgnoresCycle;
    if (w.collectionBehavior != b) w.collectionBehavior = b;
}

static void my_order(NSWindow *self, SEL cmd, NSWindowOrderingMode mode, NSInteger rel) {
    if (mode != NSWindowOut) hide(self);
    ((void (*)(id, SEL, NSWindowOrderingMode, NSInteger))orig_order)(self, cmd, mode, rel);
}
static void my_front(NSWindow *self, SEL cmd, id sender) { [self orderWindow:NSWindowAbove relativeTo:0]; }
static void my_key(NSWindow *self, SEL cmd) {}
static void my_activate_flag(id self, SEL cmd, BOOL flag) {}
static void my_activate(id self, SEL cmd) {}
static BOOL my_policy(id self, SEL cmd, NSApplicationActivationPolicy p) {
    return ((BOOL (*)(id, SEL, NSApplicationActivationPolicy))orig_policy)(self, cmd, NSApplicationActivationPolicyProhibited);
}

static IMP replace(Class c, SEL sel, IMP with) {
    Method m = class_getInstanceMethod(c, sel);
    return m ? method_setImplementation(m, with) : NULL;
}

__attribute__((constructor)) static void init(void) {
    unsetenv("DYLD_INSERT_LIBRARIES"); // not for child processes
    Class win = [NSWindow class], app = [NSApplication class];
    orig_order = replace(win, @selector(orderWindow:relativeTo:), (IMP)my_order);
    replace(win, @selector(makeKeyAndOrderFront:), (IMP)my_front);
    replace(win, @selector(orderFront:), (IMP)my_front);
    replace(win, @selector(orderFrontRegardless), (IMP)my_front);
    replace(win, @selector(makeKeyWindow), (IMP)my_key);
    replace(app, @selector(activateIgnoringOtherApps:), (IMP)my_activate_flag);
    replace(app, @selector(activate), (IMP)my_activate);
    orig_policy = replace(app, @selector(setActivationPolicy:), (IMP)my_policy);
    [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationWillFinishLaunchingNotification object:nil queue:nil
                                                  usingBlock:^(NSNotification *n) { [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited]; }];
    if (getenv("HIDEWIN_LOG"))
        [[NSNotificationCenter defaultCenter] addObserverForName:NSApplicationDidBecomeActiveNotification object:nil queue:nil
                                                      usingBlock:^(NSNotification *n) { NSLog(@"hidewin: became active %@", [NSThread callStackSymbols]); }];
    // Qt may change a window's level or style later on.
    static dispatch_source_t t;
    t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(t, dispatch_time(DISPATCH_TIME_NOW, 0), 200 * NSEC_PER_MSEC, 50 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(t, ^{ @autoreleasepool { for (NSWindow *w in NSApp.windows) if (w.visible) hide(w); } });
    dispatch_resume(t);
}
