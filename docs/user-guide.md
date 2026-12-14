# User guide

This guide is for people who draw maps and for people who watch them. Setting
the app up is covered in the [operations guide](operations.md).

## Map list

![The map list with two demo maps and their worst state](images/map-list.png)

The start page (`/`) lists all maps. The badge on the left shows each map's
worst current state, so a red badge means something on that map is critical.
From here you can create, rename, duplicate, export (JSON), import and delete
maps. Viewers (read-only accounts) only see **View**.

Every import gets new ids, so drill-down links between maps imported one by
one point nowhere. To move a set of linked maps to another installation,
export them all and import them together with the import script, which
re-points the links:

```sh
npm run maps:import -- --url http://app01:3000 overview.json detail-*.json
# With AUTH_MODE=basic, add MAP_USER and MAP_PASSWORD (an editor account).
```

## Drawing a map

![The editor: palette on the left, canvas, property panel on the right](images/editor.png)

Open a map with **Edit** (`/maps/<id>/edit`).

1. **Add elements.** Click or drag items from the palette: proxy, load balancer,
   app server, database, firewall, cloud, generic, a **group** (a frame around
   other nodes) or a **text label**. Dropping a node inside a group puts it into
   the group; dragging it out removes it.
2. **Connect them.** Drag from a node's edge handle onto another node. The arrow
   points from the node that _depends_ to the node it depends on: draw
   `proxy → backend → database`. Impact highlighting (below) follows these
   arrows.
3. **Bind to Icinga.** Select an element and pick a host or service in the
   property panel. The picker searches Icinga as you type and shows the live
   state right away, before you save.
   - A **host** binding can include all of the host's services. The node then
     shows the worst state of the host and its services, and the tooltip says
     which service is the problem.
   - Bind **connections** to a service that tests the connection, for example
     `backend01!db-connection`. Unbound connections stay neutral.
4. **Link to another map** (optional). _Opens map (drill-down)_ in the property
   panel makes the element open that map in the live view, instead of opening
   Icinga Web. Use it for overview maps whose boxes stand for whole systems.
5. **Save** with the button or Ctrl/Cmd+S. If someone else saved the map since
   you opened it, you get a conflict message instead of overwriting their work.

### Keyboard shortcuts

| Keys                         | Action                                   |
| ---------------------------- | ---------------------------------------- |
| Ctrl/Cmd+S                   | Save                                     |
| Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z | Undo, redo (100 steps)                   |
| Ctrl/Cmd+C, X, V             | Copy, cut, paste (also into another map) |
| Ctrl/Cmd+D                   | Duplicate the selection                  |
| Ctrl/Cmd+A                   | Select all                               |
| Delete / Backspace           | Delete the selection                     |
| Shift+drag                   | Box-select                               |
| Ctrl/Cmd+click               | Add to the selection                     |

Select two or more nodes to **align** them (left, center, right, top, middle,
bottom) or **distribute** them evenly.

### Version history

![The version history panel next to the canvas](images/history.png)

**History** in the toolbar lists every saved version with author, time and a
summary of the changes. **Preview** shows an old version on the canvas,
**Download** saves it as JSON, **Restore** makes it current again. A restore is
itself a new version, so it can be undone too.

## Watching a map

![Live view with problem list](images/live-view.png)

The live view (`/maps/<id>`) shows the current state of every bound element.
The header counts elements per state and shows **● Live** while updates come
from Icinga's event stream (within about a second). Otherwise it shows when
the data was last updated.

- **Hover** an element for its state, plugin output, last check and last state
  change.
- **Click** an element to open it in Icinga Web, or to open its linked map.

### States

| State                 | Color                              | Badge            |
| --------------------- | ---------------------------------- | ---------------- |
| ok                    | green                              | check mark       |
| warning               | yellow                             | exclamation mark |
| critical              | red (connections: animated dashes) | cross            |
| unknown               | purple                             | question mark    |
| unreachable           | dark grey-red                      | broken link      |
| pending               | light grey                         | hourglass        |
| stale (no fresh data) | grey, hatched                      | clock            |
| not found in Icinga   | grey                               | warning triangle |
| unbound               | neutral                            | –                |

Acknowledged problems and problems in downtime are muted and show a
speech-bubble or moon icon. Soft states have a dashed border. When the app has
had no fresh data from Icinga for a while, a banner says so and all states turn
**stale**: what you see is the last known state.

### Problem list

The panel on the right lists every bound element that is warning, critical,
unknown, unreachable or not found. Unhandled problems come before acknowledged
ones; within those, the most recent change comes first. Click a row to zoom to
the element; it flashes briefly. **Problems** in the header hides or shows the
panel; your browser remembers the choice.

"Not found" usually means a typo in a binding, or an object that was removed
from Icinga.

### Impact

![Tooltip of an impacted node naming the causes](images/impact-tooltip.png)

When a node or connection is **critical** or **unreachable**, every node that
depends on it gets an orange halo. Dependency follows the arrows: in
`proxy → backend → database`, a database outage marks the backend and the
proxy. Arrows at both ends mean the two nodes depend on each other;
connections without arrows are not dependencies. The tooltip lists the causes
under _Affected by_. **Impact** in the header switches the halos off.

A node that is down itself shows its own state and gets no halo.

### Drill-down

![The drill-down target map with the back button in the header](images/drill-down.png)

Elements with a small arrow icon link to another map. Clicking one opens that
map; the header then has a back button with the previous map's name. If the
linked map was deleted, the tooltip says _missing map_.

## Wall displays (kiosk mode)

![Kiosk mode in the dark theme](images/kiosk-dark.png)

Open `/maps/<id>?kiosk=1`. Kiosk mode hides the controls and fits the map to
the screen, also after a resize. Options, combined with `&`:

| Parameter    | Effect                                  |
| ------------ | --------------------------------------- |
| `rotate=30`  | Cycle through all maps every 30 seconds |
| `problems=1` | Show the problem list                   |
| `impact=0`   | Hide impact halos                       |

The theme follows the operating system; the selector in the header overrides
it per browser. On a wall display without a header, set the OS or browser to
dark mode.

## On a phone

<img src="images/mobile.png" alt="The live view on a phone: map on top, problem list below" width="300">

On narrow screens the header wraps and the problem list moves below the map.
Tap an element for its details. Editing works best on a larger screen.
