from pathlib import Path

from flask import Flask, jsonify

from . import db
from .config import Config


def create_app(test_config=None):
    static_dir = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
    app = Flask(__name__, static_folder=str(static_dir), static_url_path="")
    app.config.from_object(Config)
    if test_config:
        app.config.update(test_config)

    db.init_db()
    db.recover_interrupted()
    app.teardown_appcontext(db.close_db)

    from .routes import api

    app.register_blueprint(api, url_prefix="/api")

    @app.errorhandler(404)
    def not_found(e):
        if static_dir.exists():
            return app.send_static_file("index.html")
        return jsonify({"error": "not found"}), 404

    return app
