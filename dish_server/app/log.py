import logging


def get_logger() -> logging.Logger:
    """Dependency to provide a logger instance"""
    # Configure logging once at the module level

    logger = logging.getLogger("dish_server")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        # Create console handler
        handler = logging.StreamHandler()
        handler.setLevel(logging.INFO)

        # Create formatter
        formatter = logging.Formatter(
            "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
        )
        handler.setFormatter(formatter)

        # Add handler to logger
        logger.addHandler(handler)
    return logger
