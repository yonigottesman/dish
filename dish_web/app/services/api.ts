import { API_CONFIG, buildApiUrl } from '../config/api';
import { storeUser } from '../utils/authStorage';
import {
  setCachedList, setCachedRecipe, removeCachedRecipe, removeRecipeEverywhere,
  patchListFromRecipe, invalidateList,
} from '../utils/recipeCache';

// Recipe interface to match the backend data structure
export interface Recipe {
  dish_id: string;
  title: string;
  description: string;
  ingredients: string[];
  instructions: string[];
  link?: string;
  emoji?: string;
  image_ids?: string[];
  language: string;
  status?: 'processing' | 'completed' | 'failed';
  error_message?: string;
}

export interface RecipeMetadata {
  dish_id: string;
  title: string;
  description: string;
  emoji?: string;
  date_added?: string;
  status?: 'processing' | 'completed' | 'failed';
}

export interface SharedRecipe {
  dish_id: string;
  owner_username: string;
  title: string;
  description: string;
  ingredients: string[];
  instructions: string[];
  image_ids?: string[];
  link?: string;
  emoji?: string;
  language: string;
}
// User interface
export interface User {
  username: string;
  email?: string;
  full_name?: string;
}

// API service class
export class ApiService {
  /**
   * Default fetch options to include credentials for all requests
   */
  // No custom headers on purpose: none of these calls send a JSON body, and a
  // Content-Type: application/json header would force a CORS preflight
  // (an extra round trip) before every GET/POST.
  private static defaultOptions: RequestInit = {
    mode: 'cors',
    credentials: 'include', // Include cookies in all requests
  };

  /**
   * Fetch all recipes from the backend
   */
  static async getAllRecipes(): Promise<RecipeMetadata[]> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.ALL_DISHES);
      console.log(`Fetching all recipes from: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'GET',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipes: RecipeMetadata[] = await response.json();
      console.log(`Successfully fetched ${recipes.length} recipes`); // Debug log
      setCachedList(recipes);
      return recipes;
    } catch (error) {
      console.error('Error fetching all recipes:', error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.ALL_DISHES)}`);
      throw error;
    }
  }

  /**
   * Fetch a specific recipe by ID from the backend
   */
  static async getRecipeById(id: string): Promise<Recipe | null> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.DISH_BY_ID, id);
      console.log(`Fetching recipe from: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'GET',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        if (response.status === 404) {
          removeCachedRecipe(id);
          return null; // Recipe not found
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: Recipe = await response.json();
      console.log(`Successfully fetched recipe:`, recipe); // Debug log
      if (recipe.status !== 'processing') setCachedRecipe(recipe);
      return recipe;
    } catch (error) {
      console.error(`Error fetching recipe with ID ${id}:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.DISH_BY_ID, id)}`);
      throw error;
    }
  }

  /**
   * Add a new dish from a URL link
   */
  static async addDishFromLink(link: string): Promise<Recipe> {
    try {
      const url = `${buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_LINK)}?link=${encodeURIComponent(link)}`;
      console.log(`Adding dish from link: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'POST',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: Recipe = await response.json();
      console.log(`Successfully added recipe from link:`, recipe); // Debug log
      invalidateList();
      return recipe;
    } catch (error) {
      console.error(`Error adding dish from link ${link}:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_LINK)}`);
      throw error;
    }
  }

  /**
   * Add a new dish from free text
   */
  static async addDishFromText(text: string): Promise<Recipe> {
    try {
      const url = `${buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_TEXT)}?text=${encodeURIComponent(text)}`;
      console.log(`Adding dish from text: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'POST',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: Recipe = await response.json();
      console.log(`Successfully added recipe from text:`, recipe); // Debug log
      invalidateList();
      return recipe;
    } catch (error) {
      console.error(`Error adding dish from text:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_TEXT)}`);
      throw error;
    }
  }

  /**
   * Add a new dish from an uploaded image
   */
  static async addDishFromImage(imageFile: File): Promise<Recipe> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_IMAGE);
      console.log(`Adding dish from image: ${url}`); // Debug log

      // Create FormData to send the image file
      const formData = new FormData();
      formData.append('image', imageFile);

      // Use different options for file upload (no Content-Type header)
      const response = await fetch(url, {
        method: 'POST',
        mode: 'cors',
        credentials: 'include',
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: Recipe = await response.json();
      console.log(`Successfully added recipe from image:`, recipe); // Debug log
      invalidateList();
      return recipe;
    } catch (error) {
      console.error(`Error adding dish from image:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.ADD_DISH_FROM_IMAGE)}`);
      throw error;
    }
  }

  /**
   * Save edited recipe
   */
  static async saveEditedRecipe(dishId: string, updatedRecipe: Recipe, originalRecipe: Recipe, images?: File[]): Promise<Recipe> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.SAVE_EDIT, dishId);
      console.log(`Saving edited recipe to: ${url}`); // Debug log

      // Create FormData to send JSON strings as form fields and images
      const formData = new FormData();
      formData.append('updated_recipe', JSON.stringify(updatedRecipe));
      formData.append('original_recipe', JSON.stringify(originalRecipe));
      
      // Add images if provided
      if (images && images.length > 0) {
        images.forEach((image) => {
          formData.append('images', image);
        });
      }

      const response = await fetch(url, {
        method: 'PUT',
        mode: 'cors',
        credentials: 'include',
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const savedRecipe: Recipe = await response.json();
      console.log(`Successfully saved edited recipe:`, savedRecipe); // Debug log
      setCachedRecipe(savedRecipe);
      patchListFromRecipe(savedRecipe);
      return savedRecipe;
    } catch (error) {
      console.error(`Error saving edited recipe with ID ${dishId}:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.SAVE_EDIT, dishId)}`);
      throw error;
    }
  }

  /**
   * Delete a recipe
   */
  static async deleteRecipe(dishId: string): Promise<void> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.DELETE_RECIPE, dishId);
      console.log(`Deleting recipe: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'PUT',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          // Handle unauthorized - clear localStorage and redirect to login
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      console.log(`Successfully deleted recipe with ID: ${dishId}`); // Debug log
      removeRecipeEverywhere(dishId);
    } catch (error) {
      console.error(`Error deleting recipe with ID ${dishId}:`, error);
      console.error(`URL attempted: ${buildApiUrl(API_CONFIG.ENDPOINTS.DELETE_RECIPE, dishId)}`);
      throw error;
    }
  }

  /**
   * Get current user info
   */
  static async getCurrentUser(): Promise<User | null> {
    try {
      const url = buildApiUrl('/');

      const response = await fetch(url, {
        method: 'GET',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        if (response.status === 401) {
          return null; // Not authenticated
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      // Check if the response has the expected structure
      if (data.status === 'authenticated' && data.user) {
        return {
          username: data.user.username,
          email: data.user.email,
          full_name: data.user.full_name,
        };
      }
      return null;
    } catch (error) {
      console.error('Error getting current user:', error);
      return null;
    }
  }

  /**
   * Logout the current user
   */
  static async logout(): Promise<boolean> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.LOGOUT);
      console.log(`Logging out: ${url}`); // Debug log

      const response = await fetch(url, {
        method: 'GET',
        ...this.defaultOptions,
      });

      // Even if the response is not ok, we consider logout successful
      // since the goal is to clear the session
      console.log(`Logout response status: ${response.status}`);
      
      // Redirect to login page
      window.location.href = '/login';
      return true;
    } catch (error) {
      console.error('Error during logout:', error);
      // Even if there's an error, we consider logout successful
      // and redirect to login
      window.location.href = '/login';
      return true;
    }
  }

  /**
   * Get the URL for an image by its ID
   */
  static getImageUrl(imageId: string): string {
    return buildApiUrl(API_CONFIG.ENDPOINTS.IMAGE, imageId);
  }

  /**
   * Share a dish and get a shareable link
   */
  static async shareDish(dishId: string): Promise<{ dish_id: string; created: boolean }> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.SHARE_DISH, dishId);
      console.log(`Sharing dish: ${url}`);

      const response = await fetch(url, {
        method: 'POST',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const result = await response.json();
      console.log(`Successfully shared dish:`, result);
      return result;
    } catch (error) {
      console.error(`Error sharing dish with ID ${dishId}:`, error);
      throw error;
    }
  }

  /**
   * Get a shared dish by ID (no authentication required)
   */
  static async getSharedDish(dishId: string): Promise<SharedRecipe | null> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.SHARED_DISH, dishId);
      console.log(`Fetching shared dish from: ${url}`);

      const response = await fetch(url, {
        method: 'GET',
        mode: 'cors',
      });

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: SharedRecipe = await response.json();
      console.log(`Successfully fetched shared dish:`, recipe);
      return recipe;
    } catch (error) {
      console.error(`Error fetching shared dish with ID ${dishId}:`, error);
      throw error;
    }
  }

  /**
   * Get the URL for a shared image
   */
  static getSharedImageUrl(dishId: string, imageId: string): string {
    return `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.SHARED_IMAGE}/${dishId}/${imageId}`;
  }

  /**
   * Add a shared dish to the current user's account (copies data and images)
   */
  static async addSharedDish(dishId: string): Promise<Recipe> {
    try {
      const url = buildApiUrl(API_CONFIG.ENDPOINTS.ADD_SHARED_DISH, dishId);
      console.log(`Adding shared dish: ${url}`);

      const response = await fetch(url, {
        method: 'POST',
        ...this.defaultOptions,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);

        if (response.status === 401 || (errorData?.detail === "Authentication required")) {
          storeUser(null);
          window.location.href = '/login';
          throw new Error('Authentication required');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const recipe: Recipe = await response.json();
      console.log(`Successfully added shared dish:`, recipe);
      invalidateList();
      if (recipe.status !== 'processing') setCachedRecipe(recipe);
      return recipe;
    } catch (error) {
      console.error(`Error adding shared dish with ID ${dishId}:`, error);
      throw error;
    }
  }
} 