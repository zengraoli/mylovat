"""SSE 事件总线：状态先写数据库再推送，刷新后从数据库恢复。"""

import queue
import threading


class EventBus:
    def __init__(self):
        self._lock = threading.Lock()
        self._subscribers = {}  # project_id -> list[Queue]

    def subscribe(self, project_id):
        q = queue.Queue(maxsize=500)
        with self._lock:
            self._subscribers.setdefault(project_id, []).append(q)
        return q

    def unsubscribe(self, project_id, q):
        with self._lock:
            subs = self._subscribers.get(project_id, [])
            if q in subs:
                subs.remove(q)
            if not subs:
                self._subscribers.pop(project_id, None)

    def publish(self, project_id, event, data):
        with self._lock:
            subs = list(self._subscribers.get(project_id, []))
        for q in subs:
            try:
                q.put_nowait((event, data))
            except queue.Full:
                pass


bus = EventBus()
